import { MedicalRecordType } from '@prisma/client';
import {
  getStampCycle,
  GROOMING_REWARD_COUPON_ID,
  isStampEligible,
  issueGroomingRewardIfEarned,
  syncGroomingStamp,
} from './grooming-stamp';

// 10 March 2026, 02:00 in Jakarta (19:00 UTC the day before)
const MEMBER_SINCE = new Date('2026-03-09T19:00:00Z');

describe('stamp cycle (membership years, Asia/Jakarta days)', () => {
  it('starts on the join day and runs to the start of the anniversary day', () => {
    const cycle = getStampCycle(MEMBER_SINCE, new Date('2026-06-01T00:00:00Z'));

    expect(cycle).toEqual({
      index: 1,
      start: new Date('2026-03-09T17:00:00Z'),
      end: new Date('2027-03-09T17:00:00Z'),
    });
  });

  it('counts a grooming recorded earlier on the join day', () => {
    expect(
      getStampCycle(MEMBER_SINCE, new Date('2026-03-09T17:30:00Z'))?.index,
    ).toBe(1);
  });

  it('keeps the last day in year 1 and opens year 2 on the anniversary day', () => {
    expect(
      getStampCycle(MEMBER_SINCE, new Date('2027-03-09T16:59:00Z'))?.index,
    ).toBe(1);
    const second = getStampCycle(
      MEMBER_SINCE,
      new Date('2027-03-09T17:00:00Z'),
    );
    expect(second).toMatchObject({
      index: 2,
      start: new Date('2027-03-09T17:00:00Z'),
    });
    expect(second?.end).toEqual(new Date('2028-03-09T17:00:00Z'));
  });

  it('finds later years too', () => {
    expect(
      getStampCycle(MEMBER_SINCE, new Date('2029-01-01T00:00:00Z'))?.index,
    ).toBe(3);
  });

  it('handles a membership that started on 29 February', () => {
    const leap = new Date('2024-02-28T17:00:00Z'); // 29 Feb 2024 00:00 Jakarta
    expect(getStampCycle(leap, new Date('2025-02-27T00:00:00Z'))?.index).toBe(
      1,
    );
    expect(getStampCycle(leap, new Date('2025-03-02T00:00:00Z'))?.index).toBe(
      2,
    );
  });

  it('rejects a grooming from before the membership', () => {
    expect(
      getStampCycle(MEMBER_SINCE, new Date('2026-03-01T00:00:00Z')),
    ).toBeNull();
    expect(
      isStampEligible(new Date('2026-03-01T00:00:00Z'), MEMBER_SINCE),
    ).toBe(false);
  });
});

const record = (overrides: Record<string, unknown> = {}) => ({
  medicalHistoryId: 'mh-1',
  userId: 'user-1',
  type: MedicalRecordType.GROOMING,
  administeredAt: new Date('2026-06-01T00:00:00Z'),
  ...overrides,
});

const buildTx = (
  options: { existing?: Record<string, unknown> | null; member?: boolean } = {},
) => {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    grooming_stamp: {
      findUnique: jest.fn().mockResolvedValue(options.existing ?? null),
      upsert: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
      count: jest.fn().mockResolvedValue(0),
    },
    membership: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          options.member === false ? null : { created_at: MEMBER_SINCE },
        ),
    },
  };
  return { tx, client: tx as never };
};

describe('syncGroomingStamp', () => {
  it('stamps a grooming record in the first membership year', async () => {
    const { tx, client } = buildTx();

    await syncGroomingStamp(client, record());

    expect(tx.grooming_stamp.upsert).toHaveBeenCalledTimes(1);
    expect(tx.grooming_stamp.upsert.mock.calls[0][0].create).toMatchObject({
      userId: 'user-1',
      medical_historyId: 'mh-1',
      earned_at: new Date('2026-06-01T00:00:00Z'),
    });
  });

  it('does not stamp other record types', async () => {
    const { tx, client } = buildTx();

    await syncGroomingStamp(
      client,
      record({ type: MedicalRecordType.VACCINE }),
    );

    expect(tx.grooming_stamp.upsert).not.toHaveBeenCalled();
  });

  it('stamps a grooming in a later membership year', async () => {
    const { tx, client } = buildTx();

    await syncGroomingStamp(
      client,
      record({ administeredAt: new Date('2027-04-01T00:00:00Z') }),
    );

    expect(tx.grooming_stamp.upsert).toHaveBeenCalledTimes(1);
  });

  it('does not stamp a grooming from before the membership', async () => {
    const { tx, client } = buildTx();

    await syncGroomingStamp(
      client,
      record({ administeredAt: new Date('2026-01-01T00:00:00Z') }),
    );

    expect(tx.grooming_stamp.upsert).not.toHaveBeenCalled();
  });

  it('does not stamp an owner without a membership', async () => {
    const { tx, client } = buildTx({ member: false });

    await syncGroomingStamp(client, record());

    expect(tx.grooming_stamp.upsert).not.toHaveBeenCalled();
  });

  it('voids the stamp when the record stops being grooming', async () => {
    const { tx, client } = buildTx({
      existing: { id: 's-1', voided_at: null, voided_by: null },
    });

    await syncGroomingStamp(
      client,
      record({ type: MedicalRecordType.RAWAT_JALAN }),
    );

    expect(
      tx.grooming_stamp.update.mock.calls[0][0].data.voided_at,
    ).toBeInstanceOf(Date);
  });

  it('voids the stamp when the record moves to before the membership', async () => {
    const { tx, client } = buildTx({
      existing: { id: 's-1', voided_at: null, voided_by: null },
    });

    await syncGroomingStamp(
      client,
      record({ administeredAt: new Date('2026-01-01T00:00:00Z') }),
    );

    expect(tx.grooming_stamp.update).toHaveBeenCalledTimes(1);
  });

  it('leaves an already voided stamp alone when nothing counts', async () => {
    const { tx, client } = buildTx({
      existing: { id: 's-1', voided_at: new Date() },
    });

    await syncGroomingStamp(
      client,
      record({ type: MedicalRecordType.RAWAT_JALAN }),
    );

    expect(tx.grooming_stamp.update).not.toHaveBeenCalled();
  });

  it('revives a stamp that was auto-voided and counts again', async () => {
    const { tx, client } = buildTx({
      existing: { id: 's-1', voided_at: new Date(), voided_by: null },
    });

    await syncGroomingStamp(client, record());

    expect(tx.grooming_stamp.upsert.mock.calls[0][0].update).toMatchObject({
      voided_at: null,
    });
  });

  it('never revives a stamp an admin voided', async () => {
    const { tx, client } = buildTx({
      existing: { id: 's-1', voided_at: new Date(), voided_by: 'admin-1' },
    });

    await syncGroomingStamp(client, record());

    expect(tx.grooming_stamp.upsert).not.toHaveBeenCalled();
  });
});

const buildRewardTx = (
  options: { stamps?: number; issued?: boolean; created?: number } = {},
) => {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    grooming_stamp: { count: jest.fn().mockResolvedValue(options.stamps ?? 6) },
    grooming_stamp_reward: {
      findUnique: jest
        .fn()
        .mockResolvedValue(options.issued ? { id: 'r-1' } : null),
      createMany: jest.fn().mockResolvedValue({ count: options.created ?? 1 }),
    },
    coupon: { upsert: jest.fn().mockResolvedValue(undefined) },
    redemption_history: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'red-1' }),
      delete: jest.fn().mockResolvedValue(undefined),
    },
  };
  return { tx, client: tx as never };
};

const CYCLE = getStampCycle(MEMBER_SINCE, new Date('2026-06-01T00:00:00Z'))!;

describe('issueGroomingRewardIfEarned', () => {
  it('issues a free voucher that expires in 6 months on the 6th stamp', async () => {
    const { tx, client } = buildRewardTx();

    await expect(
      issueGroomingRewardIfEarned(client, 'user-1', CYCLE),
    ).resolves.toBe(true);

    expect(tx.coupon.upsert.mock.calls[0][0].create).toMatchObject({
      id: GROOMING_REWARD_COUPON_ID,
      points_cost: 0,
      is_active: false,
    });
    const data = tx.redemption_history.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ userId: 'user-1', points_spent: 0 });
    expect(data.code).toMatch(/^FVC-/);
    const sixMonths = new Date();
    sixMonths.setMonth(sixMonths.getMonth() + 6);
    expect(
      Math.abs((data.expires_at as Date).getTime() - sixMonths.getTime()),
    ).toBeLessThan(60_000);
    expect(tx.grooming_stamp_reward.createMany.mock.calls[0][0].data).toEqual([
      { userId: 'user-1', cycle: 1, redemptionId: 'red-1' },
    ]);
  });

  it('waits for the 6th stamp', async () => {
    const { tx, client } = buildRewardTx({ stamps: 5 });

    await expect(
      issueGroomingRewardIfEarned(client, 'user-1', CYCLE),
    ).resolves.toBe(false);

    expect(tx.redemption_history.create).not.toHaveBeenCalled();
  });

  it('never issues a second reward for the same year', async () => {
    const { tx, client } = buildRewardTx({ stamps: 9, issued: true });

    await expect(
      issueGroomingRewardIfEarned(client, 'user-1', CYCLE),
    ).resolves.toBe(false);

    expect(tx.redemption_history.create).not.toHaveBeenCalled();
  });

  it('drops its voucher when a concurrent request issued the reward first', async () => {
    const { tx, client } = buildRewardTx({ created: 0 });

    await expect(
      issueGroomingRewardIfEarned(client, 'user-1', CYCLE),
    ).resolves.toBe(false);

    expect(tx.redemption_history.delete).toHaveBeenCalledWith({
      where: { id: 'red-1' },
    });
  });
});

describe('syncGroomingStamp reward', () => {
  it('checks the reward after a counted stamp', async () => {
    const { tx, client } = buildTx();

    await syncGroomingStamp(client, record());

    expect(tx.grooming_stamp.count).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        voided_at: null,
        earned_at: { gte: CYCLE.start, lt: CYCLE.end },
      },
    });
  });
});
