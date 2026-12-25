import { ConflictException, NotFoundException } from '@nestjs/common';
import { MedicalRecordType, PointTransactionType, Prisma } from '@prisma/client';
import { JGetUserPointsSummaryJob } from './jobs/get-points-summary.job';
import { JGetUserPetsJob } from './jobs/get-pets.job';
import { JGetUserPetDetailJob } from './jobs/get-pet-detail.job';
import { JGetUserPetMedicalRecordsJob } from './jobs/get-pet-medical-records.job';
import { JGetUserPetVaccinesJob } from './jobs/get-pet-vaccines.job';
import { JGetUserCouponsJob } from './jobs/get-coupons.job';
import { JRedeemUserCouponJob } from './jobs/redeem-coupon.job';
import { JGetUserRedemptionsJob } from './jobs/get-redemptions.job';
import { JRedeemRewardJob } from '../reward/jobs/redeem.job';

jest.mock('../reward/jobs/redeem.job', () => ({ JRedeemRewardJob: jest.fn() }));

const USER_ID = 'user-1';

describe('JGetUserPointsSummaryJob', () => {
  const gold = {
    id: 'tier-gold',
    name: 'Gold',
    description: 'Gold perks',
    level: 3,
    required_points: 500,
    benefits: ['10% off'],
  };
  const platinum = { id: 'tier-plat', name: 'Platinum', level: 4, required_points: 1000 };

  const build = (membership: unknown, nextTier: unknown = platinum) => {
    const prisma = {
      membership: { findFirst: jest.fn().mockResolvedValue(membership) },
      tiers: { findFirst: jest.fn().mockResolvedValue(nextTier) },
      points_history: {
        groupBy: jest.fn().mockResolvedValue([
          { type: PointTransactionType.EARNED, _sum: { amount: 1450 } },
          { type: PointTransactionType.REDEEMED, _sum: { amount: -700 } },
        ]),
      },
    };
    return { prisma: prisma as never, raw: prisma };
  };

  const member = {
    id: 'membership-1',
    points: 750,
    seasonal_points: 620,
    created_at: new Date('2022-01-15T03:00:00Z'),
    tiers: gold,
  };

  it('rejects a customer who has no membership', async () => {
    const { prisma } = build(null);

    await expect(JGetUserPointsSummaryJob(prisma, USER_ID)).rejects.toThrow(NotFoundException);
  });

  it('returns balance, tier, progress and the earned/redeemed summary', async () => {
    const { prisma } = build(member);

    const result = await JGetUserPointsSummaryJob(prisma, USER_ID);

    expect(result).toEqual({
      points: 750,
      seasonal_points: 620,
      member_since: member.created_at,
      tier: gold,
      next_tier: { ...platinum, points_needed: 380 },
      progress_percent: 24,
      summary: { earned: 1450, redeemed: 700, adjustment: 0, net_change: 750 },
    });
  });

  it('looks up the membership of the signed-in user only', async () => {
    const { prisma, raw } = build(member);

    await JGetUserPointsSummaryJob(prisma, USER_ID);

    expect(raw.membership.findFirst.mock.calls[0][0].where).toMatchObject({ userId: USER_ID });
  });

  it('asks for the lowest tier above the current level', async () => {
    const { prisma, raw } = build(member);

    await JGetUserPointsSummaryJob(prisma, USER_ID);

    expect(raw.tiers.findFirst.mock.calls[0][0]).toMatchObject({
      where: { level: { gt: 3 } },
      orderBy: { level: 'asc' },
    });
  });

  it('starts from the lowest tier when the member has none', async () => {
    const { prisma, raw } = build({ ...member, tiers: null, seasonal_points: 0 });

    const result = await JGetUserPointsSummaryJob(prisma, USER_ID);

    expect(raw.tiers.findFirst.mock.calls[0][0].where).toEqual({ level: { gt: -1 } });
    expect(result.tier).toBeNull();
  });

  it('reports full progress at the highest tier', async () => {
    const { prisma } = build(member, null);

    const result = await JGetUserPointsSummaryJob(prisma, USER_ID);

    expect(result.next_tier).toBeNull();
    expect(result.progress_percent).toBe(100);
  });

  it('sums the ledger of this membership only', async () => {
    const { prisma, raw } = build(member);

    await JGetUserPointsSummaryJob(prisma, USER_ID);

    expect(raw.points_history.groupBy.mock.calls[0][0]).toMatchObject({
      by: ['type'],
      where: { membershipId: 'membership-1' },
    });
  });
});

describe('pets', () => {
  const petRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'pet-1',
    name: 'Milo',
    species: 'Anjing',
    breed: 'Golden Retriever',
    birth_date: new Date('2021-10-12T00:00:00Z'),
    is_neutered: true,
    avatar: null,
    created_at: new Date('2024-01-01T00:00:00Z'),
    updated_at: new Date('2024-02-01T00:00:00Z'),
    ...overrides,
  });

  // The totals are asked from the database per pet id, never by loading every record
  const buildPetsPrisma = (
    pets: unknown[],
    data: { totals?: unknown[]; vaccines?: unknown[]; weights?: unknown[] } = {},
  ) => {
    const groupBy = jest.fn(async (args: { where: { type?: string } }) =>
      args.where.type ? (data.vaccines ?? []) : (data.totals ?? []),
    );
    const raw = {
      pet: {
        findMany: jest.fn().mockResolvedValue(pets),
        findFirst: jest.fn().mockResolvedValue(pets[0] ?? null),
      },
      medical_history: { groupBy, findMany: jest.fn().mockResolvedValue(data.weights ?? []) },
    };
    return { prisma: raw as never, raw };
  };

  const milosTotals = {
    totals: [{ petId: 'pet-1', _count: { _all: 3 }, _max: { administered_at: new Date('2026-10-28T03:00:00Z') } }],
    vaccines: [{ petId: 'pet-1', _count: { _all: 2 } }],
    weights: [{ petId: 'pet-1', weight: 28.5 }],
  };

  describe('JGetUserPetsJob', () => {
    it('summarises every pet without embedding its medical history', async () => {
      const { prisma } = buildPetsPrisma([petRow()], milosTotals);

      const [pet] = await JGetUserPetsJob(prisma, USER_ID);

      expect(pet).toEqual({
        id: 'pet-1',
        name: 'Milo',
        species: 'Anjing',
        breed: 'Golden Retriever',
        birth_date: new Date('2021-10-12T00:00:00Z'),
        is_neutered: true,
        avatar: null,
        created_at: new Date('2024-01-01T00:00:00Z'),
        updated_at: new Date('2024-02-01T00:00:00Z'),
        last_visit_at: new Date('2026-10-28T03:00:00Z'),
        latest_weight: 28.5,
        records_count: 3,
        vaccines_count: 2,
      });
      expect(pet).not.toHaveProperty('medical_history');
      expect(pet).not.toHaveProperty('userId');
      expect(pet).not.toHaveProperty('deleted_at');
    });

    it('reports empty totals for a pet without records', async () => {
      const { prisma } = buildPetsPrisma([petRow()]);

      const [pet] = await JGetUserPetsJob(prisma, USER_ID);

      expect(pet).toMatchObject({
        last_visit_at: null,
        latest_weight: null,
        records_count: 0,
        vaccines_count: 0,
      });
    });

    it('keeps every pet with its own totals', async () => {
      const { prisma } = buildPetsPrisma([petRow(), petRow({ id: 'pet-2', name: 'Luna' })], milosTotals);

      const pets = await JGetUserPetsJob(prisma, USER_ID);

      expect(pets.map((pet) => [pet.id, pet.records_count])).toEqual([
        ['pet-1', 3],
        ['pet-2', 0],
      ]);
    });

    it('lists only live pets of the signed-in user, newest first', async () => {
      const { prisma, raw } = buildPetsPrisma([]);

      await JGetUserPetsJob(prisma, USER_ID);

      expect(raw.pet.findMany.mock.calls[0][0]).toMatchObject({
        where: { userId: USER_ID, deleted_at: null },
        orderBy: { created_at: 'desc' },
      });
    });

    it('does not read any record when the customer has no pets', async () => {
      const { prisma, raw } = buildPetsPrisma([]);

      expect(await JGetUserPetsJob(prisma, USER_ID)).toEqual([]);
      expect(raw.medical_history.groupBy).not.toHaveBeenCalled();
      expect(raw.medical_history.findMany).not.toHaveBeenCalled();
    });

    it('totals the records of these pets in the database instead of loading them', async () => {
      const { prisma, raw } = buildPetsPrisma([petRow(), petRow({ id: 'pet-2' })], milosTotals);

      await JGetUserPetsJob(prisma, USER_ID);

      const [allRecords, vaccineRecords] = raw.medical_history.groupBy.mock.calls.map((call) => call[0]);
      expect(allRecords).toMatchObject({ by: ['petId'], where: { petId: { in: ['pet-1', 'pet-2'] } } });
      expect(vaccineRecords).toMatchObject({
        by: ['petId'],
        where: { petId: { in: ['pet-1', 'pet-2'] }, type: MedicalRecordType.VACCINE },
      });
      expect(raw.medical_history.findMany.mock.calls[0][0]).toMatchObject({
        where: { petId: { in: ['pet-1', 'pet-2'] }, weight: { not: null } },
        orderBy: { administered_at: 'desc' },
        distinct: ['petId'],
      });
    });
  });

  describe('JGetUserPetDetailJob', () => {
    it('returns the summary of an owned pet', async () => {
      const { prisma, raw } = buildPetsPrisma([petRow()], milosTotals);

      const pet = await JGetUserPetDetailJob(prisma, USER_ID, 'pet-1');

      expect(pet).toMatchObject({ id: 'pet-1', records_count: 3, latest_weight: 28.5 });
      expect(raw.pet.findFirst.mock.calls[0][0].where).toEqual({
        id: 'pet-1',
        userId: USER_ID,
        deleted_at: null,
      });
    });

    it('answers not found for a pet of another customer', async () => {
      const { prisma, raw } = buildPetsPrisma([]);

      await expect(JGetUserPetDetailJob(prisma, USER_ID, 'pet-9')).rejects.toThrow(
        NotFoundException,
      );
      expect(raw.medical_history.groupBy).not.toHaveBeenCalled();
    });
  });

  describe('JGetUserPetMedicalRecordsJob', () => {
    const record = (overrides: Record<string, unknown> = {}) => ({
      id: 'mh-1',
      petId: 'pet-1',
      type: MedicalRecordType.GROOMING,
      title: 'Spa',
      complaint: null,
      clinical_signs: null,
      diagnosis: null,
      weight: 4.2,
      temperature: null,
      appetite: null,
      defecation: null,
      urination: null,
      vomiting: null,
      treatment: null,
      prescription: null,
      notes: 'Good boy',
      vaccine_name: null,
      dose_number: null,
      administered_at: new Date('2026-10-28T03:00:00Z'),
      discharged_at: null,
      discharge_notes: null,
      next_due_date: null,
      doctor_name: null,
      medical_staff_name: null,
      grooming_detail: { id: 'gd-1' },
      ...overrides,
    });

    const build = (owned: unknown = { id: 'pet-1' }, rows: unknown[] = [record()], total = 1) => {
      const prisma = {
        pet: { findFirst: jest.fn().mockResolvedValue(owned) },
        medical_history: {
          findMany: jest.fn().mockResolvedValue(rows),
          count: jest.fn().mockResolvedValue(total),
        },
      };
      return { prisma: prisma as never, raw: prisma };
    };

    const query = (overrides: Record<string, unknown> = {}) => ({
      page: 1,
      limit: 10,
      sort_order: 'desc',
      ...overrides,
    });

    it('answers not found, without reading records, for a pet of another customer', async () => {
      const { prisma, raw } = build(null);

      await expect(
        JGetUserPetMedicalRecordsJob(prisma, USER_ID, 'pet-9', query() as never),
      ).rejects.toThrow(NotFoundException);
      expect(raw.medical_history.findMany).not.toHaveBeenCalled();
    });

    it('checks ownership against the signed-in user and a live pet', async () => {
      const { prisma, raw } = build();

      await JGetUserPetMedicalRecordsJob(prisma, USER_ID, 'pet-1', query() as never);

      expect(raw.pet.findFirst.mock.calls[0][0].where).toEqual({
        id: 'pet-1',
        userId: USER_ID,
        deleted_at: null,
      });
    });

    it('replaces the grooming relation by a has_grooming_report flag', async () => {
      const { prisma } = build(undefined, [
        record(),
        record({ id: 'mh-2', type: MedicalRecordType.RAWAT_JALAN, grooming_detail: null }),
      ], 2);

      const result = await JGetUserPetMedicalRecordsJob(prisma, USER_ID, 'pet-1', query() as never);

      expect(result.data.map((item) => item.has_grooming_report)).toEqual([true, false]);
      expect(result.data[0]).not.toHaveProperty('grooming_detail');
    });

    it('filters by type and by the administered date range', async () => {
      const { prisma, raw } = build();

      await JGetUserPetMedicalRecordsJob(
        prisma,
        USER_ID,
        'pet-1',
        query({ type: 'VACCINE', startDate: '2026-01-01', endDate: '2026-03-31' }) as never,
      );

      const where = raw.medical_history.findMany.mock.calls[0][0].where;
      expect(where.petId).toBe('pet-1');
      expect(where.type).toBe('VACCINE');
      expect(where.administered_at.gte).toEqual(new Date('2026-01-01'));
      expect(where.administered_at.lte).toEqual(new Date('2026-03-31T23:59:59.999Z'));
    });

    it('does not restrict type or dates when no filter is given', async () => {
      const { prisma, raw } = build();

      await JGetUserPetMedicalRecordsJob(prisma, USER_ID, 'pet-1', query() as never);

      expect(raw.medical_history.findMany.mock.calls[0][0].where).toEqual({ petId: 'pet-1' });
    });

    it('pages newest first and reports the pagination', async () => {
      const { prisma, raw } = build(undefined, [record()], 25);

      const result = await JGetUserPetMedicalRecordsJob(
        prisma,
        USER_ID,
        'pet-1',
        query({ page: 2, limit: 10 }) as never,
      );

      expect(raw.medical_history.findMany.mock.calls[0][0]).toMatchObject({
        orderBy: [{ administered_at: 'desc' }, { id: 'desc' }],
        skip: 10,
        take: 10,
      });
      expect(result.pagination).toMatchObject({ current_page: 2, total_page: 3, total_data: 25 });
    });
  });

  describe('JGetUserPetVaccinesJob', () => {
    const vaccine = (name: string, administered: string, due: string | null) => ({
      id: `${name}-${administered}`,
      vaccine_name: name,
      dose_number: 1,
      administered_at: new Date(administered),
      next_due_date: due ? new Date(due) : null,
      doctor_name: 'drh. Sarah',
    });

    it('answers not found for a pet of another customer', async () => {
      const prisma = {
        pet: { findFirst: jest.fn().mockResolvedValue(null) },
        medical_history: { findMany: jest.fn() },
      } as never;

      await expect(JGetUserPetVaccinesJob(prisma, USER_ID, 'pet-9')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('lists vaccine records newest first with their schedule status', async () => {
      const findMany = jest.fn().mockResolvedValue([
        vaccine('Rabies', '2026-10-15T03:00:00Z', '2027-10-15T00:00:00Z'),
        vaccine('Rabies', '2025-10-15T03:00:00Z', '2026-10-15T00:00:00Z'),
        vaccine('DHPPi', '2025-05-01T03:00:00Z', '2026-05-01T00:00:00Z'),
      ]);
      const prisma = {
        pet: { findFirst: jest.fn().mockResolvedValue({ id: 'pet-1' }) },
        medical_history: { findMany },
      } as never;

      const result = await JGetUserPetVaccinesJob(
        prisma,
        USER_ID,
        'pet-1',
        new Date('2026-12-06T05:00:00Z'),
      );

      expect(result.map((item) => item.status)).toEqual(['UPCOMING', 'COMPLETED', 'OVERDUE']);
      expect(findMany.mock.calls[0][0]).toMatchObject({
        where: { petId: 'pet-1', type: MedicalRecordType.VACCINE },
        orderBy: [{ administered_at: 'desc' }, { id: 'desc' }],
        take: 200,
      });
    });
  });
});

describe('JGetUserCouponsJob', () => {
  const coupon = (id: string, cost: number) => ({
    id,
    title: `Coupon ${id}`,
    description: null,
    points_cost: cost,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
  });

  const build = (membership: unknown, rows: unknown[] = [coupon('a', 250), coupon('b', 500)]) => {
    const prisma = {
      membership: { findFirst: jest.fn().mockResolvedValue(membership) },
      coupon: {
        findMany: jest.fn().mockResolvedValue(rows),
        count: jest.fn().mockResolvedValue(rows.length),
      },
    };
    return { prisma: prisma as never, raw: prisma };
  };

  const query = (overrides: Record<string, unknown> = {}) => ({
    page: 1,
    limit: 12,
    sort_by: 'points_cost',
    sort_order: 'asc',
    redeemable_only: false,
    ...overrides,
  });

  it('flags every coupon against the balance of the member', async () => {
    const { prisma } = build({ points: 300 });

    const result = await JGetUserCouponsJob(prisma, USER_ID, query() as never);

    expect(result.data).toEqual([
      { id: 'a', title: 'Coupon a', description: null, points_cost: 250, can_redeem: true, points_short: 0 },
      { id: 'b', title: 'Coupon b', description: null, points_cost: 500, can_redeem: false, points_short: 200 },
    ]);
  });

  it('still lists coupons for a customer without membership, none redeemable', async () => {
    const { prisma } = build(null);

    const result = await JGetUserCouponsJob(prisma, USER_ID, query() as never);

    expect(result.data.map((item) => item.can_redeem)).toEqual([false, false]);
    expect(result.data[0].points_short).toBe(250);
  });

  it('lists only coupons the admin has switched on', async () => {
    const { prisma, raw } = build({ points: 300 });

    await JGetUserCouponsJob(prisma, USER_ID, query() as never);

    expect(raw.coupon.findMany.mock.calls[0][0].where).toMatchObject({ is_active: true });
    expect(raw.coupon.count.mock.calls[0][0].where).toMatchObject({ is_active: true });
  });

  it('keeps coupons switched off out of the redeemable and search results too', async () => {
    const { prisma, raw } = build({ points: 300 });

    await JGetUserCouponsJob(prisma, USER_ID, query({ redeemable_only: true, search: 'x' }) as never);

    expect(raw.coupon.findMany.mock.calls[0][0].where).toMatchObject({ is_active: true });
  });

  it('reads the balance of the signed-in user only', async () => {
    const { prisma, raw } = build({ points: 300 });

    await JGetUserCouponsJob(prisma, USER_ID, query() as never);

    expect(raw.membership.findFirst.mock.calls[0][0].where).toMatchObject({ userId: USER_ID });
  });

  it('keeps only coupons the balance covers when redeemable_only is set', async () => {
    const { prisma, raw } = build({ points: 300 });

    await JGetUserCouponsJob(prisma, USER_ID, query({ redeemable_only: true }) as never);

    expect(raw.coupon.findMany.mock.calls[0][0].where).toMatchObject({
      points_cost: { lte: 300 },
    });
  });

  it('matches the search term on title and description', async () => {
    const { prisma, raw } = build({ points: 300 });

    await JGetUserCouponsJob(prisma, USER_ID, query({ search: 'grooming' }) as never);

    const where = raw.coupon.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('grooming');
    expect(JSON.stringify(where)).toContain('title');
    expect(JSON.stringify(where)).toContain('description');
  });

  it('sorts, pages and reports the pagination', async () => {
    const { prisma, raw } = build({ points: 300 });

    const result = await JGetUserCouponsJob(
      prisma,
      USER_ID,
      query({ page: 2, limit: 1, sort_by: 'title', sort_order: 'desc' }) as never,
    );

    expect(raw.coupon.findMany.mock.calls[0][0]).toMatchObject({
      orderBy: [{ title: 'desc' }, { id: 'asc' }],
      skip: 1,
      take: 1,
    });
    expect(result.pagination.current_page).toBe(2);
  });
});

describe('JRedeemUserCouponJob', () => {
  const redeem = jest.mocked(JRedeemRewardJob);
  const KEY = '3f2b8c1e-5d4a-4e7b-9a10-aaaaaaaaaaaa';
  const created = {
    redemption: {
      id: 'red-1',
      code: 'FVC-AAAA-BBBB',
      status: 'ACTIVE',
      used_at: null,
      used_by: null,
      points_spent: 250,
      created_at: new Date('2026-12-06T04:00:00Z'),
      userId: USER_ID,
      couponId: 'coupon-1',
      users: { id: USER_ID, email: 'x@y.z', phone: '0812', first_name: 'A', last_name: 'B' },
      coupon: { id: 'coupon-1', title: 'Voucher', points_cost: 250 },
    },
    balance: { points: 500, seasonal_points: 620 },
  };
  const stored = {
    id: 'red-1',
    code: 'FVC-AAAA-BBBB',
    status: 'ACTIVE',
    points_spent: 250,
    created_at: new Date('2026-12-06T04:00:00Z'),
    couponId: 'coupon-1',
    coupon: { id: 'coupon-1', title: 'Voucher', points_cost: 250 },
  };
  const outcome = {
    redemption: stored,
    balance: { points: 500, seasonal_points: 620 },
  };

  const build = (existing: unknown = null) => {
    const raw = {
      redemption_history: { findUnique: jest.fn().mockResolvedValue(existing) },
      membership: { findFirst: jest.fn().mockResolvedValue({ points: 500, seasonal_points: 620 }) },
    };
    return { prisma: raw as never, raw };
  };
  const duplicateKey = () =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: ['userId', 'idempotency_key'] },
    });

  beforeEach(() => redeem.mockReset());

  it('redeems for the signed-in user with the key, and returns only what a customer needs', async () => {
    redeem.mockResolvedValue(created as never);
    const { prisma } = build();

    const result = await JRedeemUserCouponJob(prisma, USER_ID, 'coupon-1', KEY);

    expect(redeem).toHaveBeenCalledWith(prisma, 'coupon-1', { userId: USER_ID }, KEY);
    expect(result).toEqual(outcome);
  });

  it('answers a repeated key with the voucher it already made, without redeeming again', async () => {
    const { prisma } = build(stored);

    const result = await JRedeemUserCouponJob(prisma, USER_ID, 'coupon-1', KEY);

    expect(redeem).not.toHaveBeenCalled();
    expect(result).toEqual(outcome);
  });

  it('looks the key up for the signed-in user only', async () => {
    const { prisma, raw } = build(stored);

    await JRedeemUserCouponJob(prisma, USER_ID, 'coupon-1', KEY);

    expect(raw.redemption_history.findUnique.mock.calls[0][0].where).toEqual({
      userId_idempotency_key: { userId: USER_ID, idempotency_key: KEY },
    });
  });

  it('refuses a key that was already used for another coupon', async () => {
    const { prisma } = build({ ...stored, couponId: 'other-coupon' });

    await expect(JRedeemUserCouponJob(prisma, USER_ID, 'coupon-1', KEY)).rejects.toThrow(
      ConflictException,
    );
    expect(redeem).not.toHaveBeenCalled();
  });

  it('answers with the winning voucher when two requests with one key race', async () => {
    redeem.mockRejectedValue(duplicateKey());
    const { prisma, raw } = build();
    raw.redemption_history.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(stored);

    const result = await JRedeemUserCouponJob(prisma, USER_ID, 'coupon-1', KEY);

    expect(result).toEqual(outcome);
  });

  it('lets other failures reach the caller unchanged', async () => {
    redeem.mockRejectedValue(new NotFoundException('Coupon not found'));
    const { prisma } = build();

    await expect(JRedeemUserCouponJob(prisma, USER_ID, 'missing', KEY)).rejects.toThrow(
      'Coupon not found',
    );
  });

  it('does not treat a unique violation on another column as a repeat', async () => {
    redeem.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: ['code'] },
      }),
    );
    const { prisma } = build();

    await expect(JRedeemUserCouponJob(prisma, USER_ID, 'coupon-1', KEY)).rejects.toThrow(
      Prisma.PrismaClientKnownRequestError,
    );
  });
});

describe('JGetUserRedemptionsJob', () => {
  const voucher = (overrides: Record<string, unknown> = {}) => ({
    id: 'red-1',
    code: 'FVC-AAAA-BBBB',
    status: 'ACTIVE',
    points_spent: 250,
    created_at: new Date('2026-12-06T04:00:00Z'),
    used_at: null,
    coupon: { id: 'coupon-1', title: 'Voucher Pet Shop', description: null },
    ...overrides,
  });

  const build = (rows: unknown[] = [voucher()], total = rows.length) => {
    const prisma = {
      redemption_history: {
        findMany: jest.fn().mockResolvedValue(rows),
        count: jest.fn().mockResolvedValue(total),
      },
    };
    return { prisma: prisma as never, raw: prisma };
  };

  const query = (overrides: Record<string, unknown> = {}) => ({ page: 1, limit: 10, ...overrides });

  it('lists the vouchers of the signed-in customer', async () => {
    const { prisma, raw } = build();

    const result = await JGetUserRedemptionsJob(prisma, USER_ID, query() as never);

    expect(result.data).toEqual([voucher()]);
    expect(raw.redemption_history.findMany.mock.calls[0][0].where).toMatchObject({ userId: USER_ID });
  });

  it('skips redemptions that have no voucher code (made before vouchers existed)', async () => {
    const { prisma, raw } = build();

    await JGetUserRedemptionsJob(prisma, USER_ID, query() as never);

    expect(raw.redemption_history.findMany.mock.calls[0][0].where).toMatchObject({
      code: { not: null },
    });
    expect(raw.redemption_history.count.mock.calls[0][0].where).toMatchObject({ code: { not: null } });
  });

  it('filters by status when asked', async () => {
    const { prisma, raw } = build();

    await JGetUserRedemptionsJob(prisma, USER_ID, query({ status: 'USED' }) as never);

    expect(raw.redemption_history.findMany.mock.calls[0][0].where).toMatchObject({ status: 'USED' });
  });

  it('does not filter by status otherwise', async () => {
    const { prisma, raw } = build();

    await JGetUserRedemptionsJob(prisma, USER_ID, query() as never);

    expect(raw.redemption_history.findMany.mock.calls[0][0].where).not.toHaveProperty('status');
  });

  it('shows the newest first with a stable order and pages the result', async () => {
    const { prisma, raw } = build([voucher()], 25);

    const result = await JGetUserRedemptionsJob(prisma, USER_ID, query({ page: 2, limit: 10 }) as never);

    expect(raw.redemption_history.findMany.mock.calls[0][0]).toMatchObject({
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip: 10,
      take: 10,
    });
    expect(result.pagination).toMatchObject({ current_page: 2, total_page: 3, total_data: 25 });
  });

  it('selects only what the customer needs, never the admin who marked it', async () => {
    const { prisma, raw } = build();

    await JGetUserRedemptionsJob(prisma, USER_ID, query() as never);

    const select = raw.redemption_history.findMany.mock.calls[0][0].select;
    expect(select).toMatchObject({ code: true, status: true, used_at: true, coupon: expect.anything() });
    expect(select).not.toHaveProperty('used_by');
    expect(select).not.toHaveProperty('userId');
  });
});
