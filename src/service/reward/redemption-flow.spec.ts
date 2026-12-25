import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PointTransactionType, RedemptionStatus } from '@prisma/client';
import { JRedeemRewardJob } from './jobs/redeem.job';
import { JUseRedemptionJob } from './jobs/redemption-use.job';
import { JGetRedemptionByCodeJob } from './jobs/redemption-by-code.job';
import { generateRedemptionCode } from './redemption-code';
import { GROOMING_REWARD_COUPON_ID } from '../../common/loyalty/grooming-stamp';
import { applyPointsChange } from '../../common/loyalty/points-ledger';

jest.mock('../../common/loyalty/points-ledger', () => ({ applyPointsChange: jest.fn() }));
jest.mock('./redemption-code', () => ({
  ...jest.requireActual('./redemption-code'),
  generateRedemptionCode: jest.fn(),
}));

const USER_ID = 'user-1';
const ADMIN_ID = 'admin-1';

describe('JRedeemRewardJob', () => {
  const coupon = { id: 'coupon-1', title: 'Free Grooming', points_cost: 500, is_active: true };

  const build = (overrides: { coupon?: unknown; membership?: unknown; takenCodes?: string[] } = {}) => {
    const taken = new Set(overrides.takenCodes ?? []);
    const create = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'red-1',
      created_at: new Date('2026-12-06T04:00:00Z'),
      status: RedemptionStatus.ACTIVE,
      used_at: null,
      used_by: null,
      users: { id: USER_ID },
      coupon: { id: coupon.id, title: coupon.title, points_cost: coupon.points_cost },
      ...data,
    }));
    const tx = {
      coupon: {
        findUnique: jest.fn().mockResolvedValue('coupon' in overrides ? overrides.coupon : coupon),
      },
      membership: {
        findFirst: jest
          .fn()
          .mockResolvedValue('membership' in overrides ? overrides.membership : { id: 'membership-1' }),
      },
      redemption_history: {
        findUnique: jest.fn(async ({ where }: { where: { code: string } }) =>
          taken.has(where.code) ? { id: 'someone-else' } : null,
        ),
        create,
      },
    };
    const prisma = { $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
    return { prisma: prisma as never, tx, create };
  };

  beforeEach(() => {
    jest.mocked(applyPointsChange).mockReset();
    jest.mocked(applyPointsChange).mockResolvedValue({ points: 250, seasonal_points: 620 } as never);
    jest.mocked(generateRedemptionCode).mockReset();
    jest.mocked(generateRedemptionCode).mockReturnValue('FVC-AAAA-BBBB');
  });

  it('creates an active voucher with a code for the customer', async () => {
    const { prisma, create } = build();

    const result = await JRedeemRewardJob(prisma, 'coupon-1', { userId: USER_ID });

    expect(create.mock.calls[0][0].data).toEqual({
      userId: USER_ID,
      couponId: 'coupon-1',
      points_spent: 500,
      code: 'FVC-AAAA-BBBB',
    });
    expect(result.redemption).toMatchObject({ code: 'FVC-AAAA-BBBB', status: RedemptionStatus.ACTIVE });
    expect(result.balance).toEqual({ points: 250, seasonal_points: 620 });
  });

  it('spends the points of the coupon and ties the ledger row to the voucher', async () => {
    const { prisma } = build();

    await JRedeemRewardJob(prisma, 'coupon-1', { userId: USER_ID });

    expect(applyPointsChange).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        membershipId: 'membership-1',
        amount: -500,
        type: PointTransactionType.REDEEMED,
        referenceId: 'red-1',
      }),
    );
  });

  it('rejects a coupon the admin has switched off', async () => {
    const { prisma, create } = build({ coupon: { ...coupon, is_active: false } });

    await expect(JRedeemRewardJob(prisma, 'coupon-1', { userId: USER_ID })).rejects.toThrow(
      BadRequestException,
    );
    expect(create).not.toHaveBeenCalled();
    expect(applyPointsChange).not.toHaveBeenCalled();
  });

  it('never sells the free grooming reward for points, even when it is switched on', async () => {
    const { prisma, create } = build({
      coupon: { ...coupon, id: GROOMING_REWARD_COUPON_ID, points_cost: 0, is_active: true },
    });

    await expect(
      JRedeemRewardJob(prisma, GROOMING_REWARD_COUPON_ID, { userId: USER_ID }),
    ).rejects.toThrow(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects an unknown coupon', async () => {
    const { prisma } = build({ coupon: null });

    await expect(JRedeemRewardJob(prisma, 'missing', { userId: USER_ID })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rejects a customer without membership before creating anything', async () => {
    const { prisma, create } = build({ membership: null });

    await expect(JRedeemRewardJob(prisma, 'coupon-1', { userId: USER_ID })).rejects.toThrow(
      NotFoundException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('draws another code when the first one is already taken', async () => {
    jest
      .mocked(generateRedemptionCode)
      .mockReturnValueOnce('FVC-TAKEN-0001')
      .mockReturnValueOnce('FVC-FRESH-0002');
    const { prisma, create } = build({ takenCodes: ['FVC-TAKEN-0001'] });

    const result = await JRedeemRewardJob(prisma, 'coupon-1', { userId: USER_ID });

    expect(create.mock.calls[0][0].data.code).toBe('FVC-FRESH-0002');
    expect(result.redemption.code).toBe('FVC-FRESH-0002');
  });

  it('gives up instead of looping forever when every drawn code is taken', async () => {
    jest.mocked(generateRedemptionCode).mockReturnValue('FVC-TAKEN-0001');
    const { prisma, create } = build({ takenCodes: ['FVC-TAKEN-0001'] });

    await expect(JRedeemRewardJob(prisma, 'coupon-1', { userId: USER_ID })).rejects.toThrow(
      'voucher code',
    );
    expect(create).not.toHaveBeenCalled();
  });
});

describe('JUseRedemptionJob', () => {
  const used = {
    id: 'red-1',
    code: 'FVC-AAAA-BBBB',
    status: RedemptionStatus.USED,
    used_at: new Date('2026-12-06T05:00:00Z'),
    used_by: ADMIN_ID,
  };

  const build = (updated: number, existing: unknown = null) => {
    const raw = {
      redemption_history: {
        updateMany: jest.fn().mockResolvedValue({ count: updated }),
        findUnique: jest.fn().mockResolvedValue(existing),
        findUniqueOrThrow: jest.fn().mockResolvedValue(used),
      },
    };
    return { prisma: raw as never, raw };
  };

  it('marks an active voucher as used by the admin', async () => {
    const { prisma, raw } = build(1);

    const result = await JUseRedemptionJob(prisma, 'red-1', ADMIN_ID);

    const args = raw.redemption_history.updateMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ id: 'red-1', status: RedemptionStatus.ACTIVE });
    expect(args.data).toMatchObject({ status: RedemptionStatus.USED, used_by: ADMIN_ID });
    expect(args.data.used_at).toBeInstanceOf(Date);
    expect(result).toBe(used);
  });

  it('only updates a voucher that is still active, so two cashiers cannot both use it', async () => {
    const { prisma, raw } = build(0, { status: RedemptionStatus.USED, code: 'FVC-AAAA-BBBB' });

    await expect(JUseRedemptionJob(prisma, 'red-1', ADMIN_ID)).rejects.toThrow(ConflictException);
    expect(raw.redemption_history.updateMany.mock.calls[0][0].where.status).toBe(RedemptionStatus.ACTIVE);
  });

  it('refuses a voucher that is past its expiry and says so', async () => {
    const { prisma, raw } = build(0, {
      status: RedemptionStatus.ACTIVE,
      code: 'FVC-AAAA-BBBB',
      expires_at: new Date('2020-01-01T00:00:00Z'),
    });

    await expect(JUseRedemptionJob(prisma, 'red-1', ADMIN_ID)).rejects.toThrow('Coupon has expired');
    expect(raw.redemption_history.updateMany.mock.calls[0][0].where.OR).toEqual([
      { expires_at: null },
      { expires_at: { gt: expect.any(Date) } },
    ]);
  });

  it('answers not found for an unknown redemption', async () => {
    const { prisma } = build(0, null);

    await expect(JUseRedemptionJob(prisma, 'nope', ADMIN_ID)).rejects.toThrow(NotFoundException);
  });

  it('treats a redemption without a voucher code as not found', async () => {
    const { prisma } = build(0, { status: RedemptionStatus.ACTIVE, code: null });

    await expect(JUseRedemptionJob(prisma, 'legacy', ADMIN_ID)).rejects.toThrow(NotFoundException);
  });
});

describe('JGetRedemptionByCodeJob', () => {
  it('finds the voucher by the code as typed, ignoring case and spaces', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'red-1' });
    const prisma = { redemption_history: { findUnique } } as never;

    const result = await JGetRedemptionByCodeJob(prisma, '  fvc-aaaa-bbbb ');

    expect(findUnique.mock.calls[0][0].where).toEqual({ code: 'FVC-AAAA-BBBB' });
    expect(result).toEqual({ id: 'red-1' });
  });

  it('includes the customer and the coupon so the cashier can check them', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'red-1' });
    const prisma = { redemption_history: { findUnique } } as never;

    await JGetRedemptionByCodeJob(prisma, 'FVC-AAAA-BBBB');

    expect(findUnique.mock.calls[0][0].include).toMatchObject({
      users: expect.anything(),
      coupon: expect.anything(),
    });
  });

  it('answers not found for a code nobody holds', async () => {
    const prisma = { redemption_history: { findUnique: jest.fn().mockResolvedValue(null) } } as never;

    await expect(JGetRedemptionByCodeJob(prisma, 'FVC-NONE-0000')).rejects.toThrow(NotFoundException);
  });
});

describe('JRedeemRewardJob idempotency key', () => {
  it('stores the key on the voucher so a repeat can be recognised', async () => {
    jest.mocked(generateRedemptionCode).mockReturnValue('FVC-AAAA-BBBB');
    jest.mocked(applyPointsChange).mockResolvedValue({ points: 1, seasonal_points: 1 } as never);
    const create = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'red-1', ...data }));
    const tx = {
      coupon: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', title: 'T', points_cost: 5, is_active: true }) },
      membership: { findFirst: jest.fn().mockResolvedValue({ id: 'm1' }) },
      redemption_history: { findUnique: jest.fn().mockResolvedValue(null), create },
    };
    const prisma = { $transaction: jest.fn(async (fn: (c: typeof tx) => unknown) => fn(tx)) } as never;

    await JRedeemRewardJob(prisma, 'c1', { userId: 'user-1' }, 'key-1');

    expect(create.mock.calls[0][0].data.idempotency_key).toBe('key-1');
  });
});
