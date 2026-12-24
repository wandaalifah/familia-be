import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { GroomingStampSource, RedemptionStatus } from '@prisma/client';
import { createManualStampSchema, voidStampSchema } from './dto/stamp.dto';
import { JGetStampProgressJob } from './jobs/progress.job';
import { JCreateManualStampJob } from './jobs/create-manual.job';
import { JVoidStampJob } from './jobs/void.job';
import {
  GROOMING_REWARD_COUPON_ID,
  issueGroomingRewardIfEarned,
} from '../../common/loyalty/grooming-stamp';
import { JUpdateRewardJob } from '../reward/jobs/update.job';

jest.mock('../../common/loyalty/grooming-stamp', () => ({
  ...jest.requireActual('../../common/loyalty/grooming-stamp'),
  issueGroomingRewardIfEarned: jest.fn().mockResolvedValue(false),
}));

const USER_ID = '8f14e45f-ceea-467a-9575-6a1b2c3d4e5f';
// 10 March 2026 in Jakarta
const MEMBER_SINCE = new Date('2026-03-09T19:00:00Z');

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

describe('stamp dto', () => {
  it('requires a note for a manual stamp and for a void', () => {
    expect(
      createManualStampSchema.safeParse({ userId: USER_ID, note: ' ' }).success,
    ).toBe(false);
    expect(voidStampSchema.safeParse({}).success).toBe(false);
    expect(voidStampSchema.safeParse({ note: 'Salah input' }).success).toBe(
      true,
    );
  });

  it('rejects a userId that is not a uuid', () => {
    expect(
      createManualStampSchema.safeParse({ userId: 'x', note: 'ok' }).success,
    ).toBe(false);
  });
});

describe('JGetStampProgressJob', () => {
  const stamp = (id: string, voided = false) => ({
    id,
    earned_at: new Date('2026-05-01T00:00:00Z'),
    source: GroomingStampSource.RECORD,
    note: voided ? 'Salah input' : null,
    voided_at: voided ? new Date() : null,
  });

  const build = (
    options: {
      stamps?: unknown[];
      membership?: unknown;
      rewards?: unknown[];
    } = {},
  ) => {
    const findMany = jest.fn().mockResolvedValue(options.stamps ?? []);
    const prisma = {
      membership: {
        findFirst: jest
          .fn()
          .mockResolvedValue(
            'membership' in options
              ? options.membership
              : { created_at: MEMBER_SINCE },
          ),
      },
      grooming_stamp: { findMany },
      grooming_stamp_reward: {
        findMany: jest.fn().mockResolvedValue(options.rewards ?? []),
      },
    };
    return { prisma: prisma as never, findMany };
  };

  it('reports the progress of a member without admin-only fields', async () => {
    const { prisma, findMany } = build({ stamps: [stamp('a'), stamp('b')] });

    const result = await JGetStampProgressJob(prisma, USER_ID);

    expect(result).toMatchObject({
      target: 6,
      count: 2,
      remaining: 4,
      reward: null,
    });
    expect(result.stamps[0]).not.toHaveProperty('note');
    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ userId: USER_ID, voided_at: null });
    expect(where.earned_at.gte).toEqual(new Date('2026-03-09T17:00:00Z'));
    expect(where.earned_at.lt).toEqual(new Date('2027-03-09T17:00:00Z'));
    expect(result).toMatchObject({ cycle: 1, unused_rewards: [] });
  });

  it('caps the count at the target but keeps every stamp listed', async () => {
    const stamps = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => stamp(id));
    const { prisma } = build({ stamps });

    const result = await JGetStampProgressJob(prisma, USER_ID);

    expect(result).toMatchObject({ count: 6, remaining: 0 });
    expect(result.stamps).toHaveLength(7);
  });

  it('shows the reward voucher once issued', async () => {
    const reward = {
      cycle: 1,
      issued_at: new Date('2026-08-01T00:00:00Z'),
      redemption: {
        id: 'red-1',
        code: 'FVC-AAAA-BBBB',
        status: RedemptionStatus.ACTIVE,
        used_at: null,
        expires_at: new Date('2099-01-01T00:00:00Z'),
      },
    };
    const { prisma } = build({ rewards: [reward] });

    const result = await JGetStampProgressJob(prisma, USER_ID);

    expect(result.reward).toMatchObject({
      redemption_id: 'red-1',
      code: 'FVC-AAAA-BBBB',
      status: 'ACTIVE',
    });
  });

  it('carries an unused reward from an earlier year over to the next card', async () => {
    const old = {
      cycle: 1,
      issued_at: new Date('2026-08-01T00:00:00Z'),
      redemption: {
        id: 'red-old',
        code: 'FVC-OLD',
        status: RedemptionStatus.ACTIVE,
        used_at: null,
        expires_at: new Date('2099-01-01T00:00:00Z'),
      },
    };
    const used = {
      cycle: 2,
      issued_at: new Date('2027-08-01T00:00:00Z'),
      redemption: {
        id: 'red-used',
        code: 'FVC-USED',
        status: RedemptionStatus.USED,
        used_at: new Date(),
      },
    };
    const { prisma } = build({
      membership: { created_at: new Date('2025-01-01T00:00:00Z') },
      rewards: [used, old],
    });

    const result = await JGetStampProgressJob(prisma, USER_ID);

    expect(result.cycle).toBe(2);
    expect(result.reward).toMatchObject({ cycle: 2, status: 'USED' });
    expect(result.unused_rewards.map((r) => r.redemption_id)).toEqual([
      'red-old',
    ]);
  });

  it('shows an unused voucher past its expiry as EXPIRED and does not carry it over', async () => {
    const lapsed = (cycle: number) => ({
      cycle,
      issued_at: new Date('2025-02-01T00:00:00Z'),
      redemption: {
        id: `red-${cycle}`,
        code: 'FVC-OLD',
        status: RedemptionStatus.ACTIVE,
        used_at: null,
        expires_at: new Date('2025-08-01T00:00:00Z'),
      },
    });
    const { prisma } = build({
      membership: { created_at: new Date('2025-01-01T00:00:00Z') },
      rewards: [lapsed(2), lapsed(1)],
    });

    const result = await JGetStampProgressJob(prisma, USER_ID);

    expect(result.reward).toMatchObject({ cycle: 2, status: 'EXPIRED' });
    expect(result.unused_rewards).toEqual([]);
  });

  it('lets an admin see voided stamps with their notes', async () => {
    const { prisma, findMany } = build({
      stamps: [stamp('a'), stamp('b', true)],
    });

    const result = await JGetStampProgressJob(prisma, USER_ID, {
      forAdmin: true,
    });

    expect(findMany.mock.calls[0][0].where).toMatchObject({ userId: USER_ID });
    expect(findMany.mock.calls[0][0].where).not.toHaveProperty('voided_at');
    expect(result.count).toBe(1);
    expect(result.stamps[1]).toMatchObject({ note: 'Salah input' });
  });

  it('gives a member without membership an empty card but an admin lookup a 404', async () => {
    const { prisma } = build({ membership: null });

    await expect(JGetStampProgressJob(prisma, USER_ID)).resolves.toMatchObject({
      count: 0,
      window: null,
    });
    await expect(
      JGetStampProgressJob(prisma, USER_ID, { requireMembership: true }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('JCreateManualStampJob', () => {
  const build = (membership: unknown = { created_at: MEMBER_SINCE }) => {
    const create = jest.fn(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 's-1',
        voided_at: null,
        ...data,
      }),
    );
    const tx = {
      membership: { findFirst: jest.fn().mockResolvedValue(membership) },
      grooming_stamp: { create },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    return { prisma: prisma as never, create };
  };

  it('records the admin and the note on a MANUAL stamp', async () => {
    const { prisma, create } = build();

    await JCreateManualStampJob(prisma, 'admin-1', {
      userId: USER_ID,
      earned_at: '2026-06-01T00:00:00.000Z',
      note: 'Grooming di cabang lain',
    });

    expect(create.mock.calls[0][0].data).toMatchObject({
      userId: USER_ID,
      source: GroomingStampSource.MANUAL,
      created_by: 'admin-1',
      note: 'Grooming di cabang lain',
    });
    expect(issueGroomingRewardIfEarned).toHaveBeenCalled();
  });

  it('refuses a date before the membership started', async () => {
    const { prisma, create } = build();

    await expect(
      JCreateManualStampJob(prisma, 'admin-1', {
        userId: USER_ID,
        earned_at: '2026-01-01T00:00:00.000Z',
        note: 'Terlalu awal',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a date in the future', async () => {
    const { prisma, create } = build();
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();

    await expect(
      JCreateManualStampJob(prisma, 'admin-1', {
        userId: USER_ID,
        earned_at: tomorrow,
        note: 'Besok',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses an owner without membership', async () => {
    const { prisma } = build(null);

    await expect(
      JCreateManualStampJob(prisma, 'admin-1', {
        userId: USER_ID,
        note: 'Tanpa member',
      }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('JVoidStampJob', () => {
  const build = (options: { count: number; exists?: boolean }) => {
    const updateMany = jest.fn().mockResolvedValue({ count: options.count });
    const prisma = {
      grooming_stamp: {
        updateMany,
        findUnique: jest
          .fn()
          .mockResolvedValue(options.exists === false ? null : { id: 's-1' }),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ id: 's-1', voided_at: new Date() }),
      },
    };
    return { prisma: prisma as never, updateMany };
  };

  it('voids an active stamp and records who did it', async () => {
    const { prisma, updateMany } = build({ count: 1 });

    await JVoidStampJob(prisma, 'admin-1', 's-1', { note: 'Salah input' });

    expect(updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 's-1', voided_at: null },
      data: { voided_by: 'admin-1', note: 'Salah input' },
    });
  });

  it('answers 409 for a stamp that is already voided and 404 for an unknown one', async () => {
    await expect(
      JVoidStampJob(build({ count: 0 }).prisma, 'a', 's-1', { note: 'x' }),
    ).rejects.toThrow(ConflictException);
    await expect(
      JVoidStampJob(build({ count: 0, exists: false }).prisma, 'a', 's-9', {
        note: 'x',
      }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('the hidden free grooming coupon', () => {
  it('cannot be edited through the generic coupon endpoint', async () => {
    const update = jest.fn();
    const prisma = { coupon: { update } } as never;

    await expect(
      JUpdateRewardJob(prisma, GROOMING_REWARD_COUPON_ID, { is_active: true }),
    ).rejects.toThrow(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });
});
