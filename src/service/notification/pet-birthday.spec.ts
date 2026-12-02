import { NotificationCategory, PointTransactionType, Prisma } from '@prisma/client';
import { applyPointsChange } from '../../common/loyalty/points-ledger';
import { createTierSchema } from '../tiers/dto/create.dto';
import { updateTierSchema } from '../tiers/dto/update.dto';
import { JRunPetBirthdaysJob } from './jobs/pet-birthday.job';
import { findBirthdayCelebrations, PetBirthdayRow } from './pet-birthday-rules';

jest.mock('../../common/loyalty/points-ledger', () => ({
  applyPointsChange: jest.fn().mockResolvedValue({}),
}));

const jakarta = (isoDate: string, time = '12:00'): Date => new Date(`${isoDate}T${time}:00+07:00`);

const pet = (overrides: Partial<PetBirthdayRow> = {}): PetBirthdayRow => ({
  id: 'pet-1',
  name: 'Mochi',
  userId: 'user-1',
  birthDate: jakarta('2020-03-05'),
  membershipId: 'm-1',
  giftPoints: 250,
  ...overrides,
});

const celebrate = (isoDate: string, pets: PetBirthdayRow[], time = '00:30') =>
  findBirthdayCelebrations(pets, jakarta(isoDate, time));

describe('findBirthdayCelebrations', () => {
  it('finds a pet on its birthday with its age', () => {
    const [match] = celebrate('2026-03-05', [pet()]);

    expect(match).toMatchObject({ pet: { id: 'pet-1' }, age: 6, year: 2026 });
    expect(match.birthdayDate).toEqual(jakarta('2026-03-05', '00:00'));
  });

  it('does not match on other days of the year', () => {
    expect(celebrate('2026-03-08', [pet()])).toEqual([]);
    expect(celebrate('2026-03-04', [pet()])).toEqual([]);
  });

  it('catches up a missed run for the previous two days only', () => {
    expect(celebrate('2026-03-06', [pet()])).toHaveLength(1);
    expect(celebrate('2026-03-07', [pet()])).toHaveLength(1);
    expect(celebrate('2026-03-08', [pet()])).toEqual([]);
  });

  it('uses the Jakarta calendar day, whichever way the date was stored', () => {
    const storedAsUtcMidnight = pet({ birthDate: new Date('2020-03-05T00:00:00Z') });
    const storedAsJakartaMidnight = pet({ birthDate: new Date('2020-03-04T17:00:00Z') });

    expect(celebrate('2026-03-05', [storedAsUtcMidnight, storedAsJakartaMidnight])).toHaveLength(2);
  });

  it('skips a pet born today: that is not a birthday yet', () => {
    expect(celebrate('2026-03-05', [pet({ birthDate: jakarta('2026-03-05') })])).toEqual([]);
  });

  describe('born on 29 February', () => {
    const leapPet = pet({ birthDate: jakarta('2020-02-29') });

    it('is celebrated on 28 February in a regular year', () => {
      expect(celebrate('2026-02-28', [leapPet])).toHaveLength(1);
      expect(celebrate('2026-03-02', [leapPet])).toHaveLength(1); // last day of the catch-up
      expect(celebrate('2026-03-03', [leapPet])).toEqual([]);
    });

    it('is celebrated on 29 February in a leap year, not on the 28th', () => {
      expect(celebrate('2028-02-29', [leapPet])).toHaveLength(1);
      expect(celebrate('2028-02-28', [leapPet])).toEqual([]);
    });
  });

  it('works across the new year', () => {
    const newYearPet = pet({ birthDate: jakarta('2020-12-31') });

    expect(celebrate('2027-01-01', [newYearPet])[0].birthdayDate).toEqual(
      jakarta('2026-12-31', '00:00'),
    );
    // 1 January 00:00 WIB is still 31 December in UTC, but the gift year is the Jakarta one
    expect(celebrate('2027-01-01', [pet({ birthDate: jakarta('2020-01-01') })])[0].year).toBe(2027);
  });
});

describe('JRunPetBirthdaysJob', () => {
  const NOW = jakarta('2026-03-05', '00:30');
  const applyPoints = applyPointsChange as jest.Mock;

  const stored = (overrides: Record<string, unknown> = {}) => ({
    id: 'pet-1',
    name: 'Mochi',
    userId: 'user-1',
    birth_date: jakarta('2020-03-05'),
    users: { membership: { id: 'm-1', tiers: { pet_birthday_gift_points: 250 } } },
    ...overrides,
  });

  const build = (pets: unknown[], createImpl?: jest.Mock) => {
    const create = createImpl ?? jest.fn().mockResolvedValue({});
    const tx = { notification_history: { create } };
    const findMany = jest.fn().mockResolvedValue(pets);
    const prisma = {
      pet: { findMany },
      $transaction: jest.fn(async (work: (client: unknown) => unknown) => work(tx)),
    };
    return { prisma: prisma as never, create, findMany };
  };

  const duplicate = () =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    });

  beforeEach(() => {
    applyPoints.mockClear();
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('only looks at active pets with a birth date and an active owner', async () => {
    const { prisma, findMany } = build([]);

    await JRunPetBirthdaysJob(prisma, NOW);

    expect(findMany.mock.calls[0][0].where).toEqual({
      deleted_at: null,
      birth_date: { not: null },
      users: { deleted_at: null },
    });
  });

  it('sends the greeting and gives the tier gift in one transaction', async () => {
    const { prisma, create } = build([stored()]);

    const result = await JRunPetBirthdaysJob(prisma, NOW);

    expect(create.mock.calls[0][0].data).toMatchObject({
      petId: 'pet-1',
      userId: 'user-1',
      category: NotificationCategory.PET_BIRTHDAY,
      target_due_date: jakarta('2026-03-05', '00:00'),
      title: 'Selamat ulang tahun Mochi!',
    });
    expect(create.mock.calls[0][0].data.message).toContain('ke-6');
    expect(create.mock.calls[0][0].data.message).toContain('250 poin');
    expect(applyPoints).toHaveBeenCalledWith(expect.anything(), {
      membershipId: 'm-1',
      amount: 250,
      type: PointTransactionType.ADJUSTMENT,
      description: 'Pet birthday gift: Mochi (2026)',
      referenceId: 'pet-birthday:pet-1:2026',
      countForTier: false,
    });
    expect(result).toEqual({ celebrated: 1, gifted: 1, skipped: 0, failed: 0 });
  });

  it.each([
    ['has no membership', { users: { membership: null } }],
    ['has no tier', { users: { membership: { id: 'm-1', tiers: null } } }],
    [
      'is on a tier without a gift',
      { users: { membership: { id: 'm-1', tiers: { pet_birthday_gift_points: null } } } },
    ],
  ])('sends only the greeting when the owner %s', async (_case, overrides) => {
    const { prisma, create } = build([stored(overrides)]);

    const result = await JRunPetBirthdaysJob(prisma, NOW);

    expect(applyPoints).not.toHaveBeenCalled();
    expect(create.mock.calls[0][0].data.message).not.toContain('poin');
    expect(result).toMatchObject({ celebrated: 1, gifted: 0 });
  });

  it('does nothing twice: a repeated run neither notifies nor pays again', async () => {
    const { prisma } = build([stored()], jest.fn().mockRejectedValue(duplicate()));

    const result = await JRunPetBirthdaysJob(prisma, NOW);

    expect(result).toEqual({ celebrated: 0, gifted: 0, skipped: 1, failed: 0 });
    expect(applyPoints).not.toHaveBeenCalled();
  });

  it('keeps going when one pet fails and reports it', async () => {
    const create = jest
      .fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValue({});
    const { prisma } = build(
      [stored(), stored({ id: 'pet-2', name: 'Kiko', userId: 'user-2' })],
      create,
    );

    const result = await JRunPetBirthdaysJob(prisma, NOW);

    expect(result).toEqual({ celebrated: 1, gifted: 1, skipped: 0, failed: 1 });
  });

  it('ignores pets whose birthday is not within the window', async () => {
    const { prisma, create } = build([stored({ birth_date: jakarta('2020-07-01') })]);

    await JRunPetBirthdaysJob(prisma, NOW);

    expect(create).not.toHaveBeenCalled();
  });
});

describe('tier gift setting', () => {
  it('can be set on create and update, and cleared with null', () => {
    const tier = { name: 'Silver', level: 2 };

    expect(createTierSchema.parse({ ...tier, pet_birthday_gift_points: 250 })).toMatchObject({
      pet_birthday_gift_points: 250,
    });
    expect(updateTierSchema.parse({ pet_birthday_gift_points: null })).toMatchObject({
      pet_birthday_gift_points: null,
    });
  });

  it.each([0, -5, 1.5])('rejects %s', (value) => {
    expect(updateTierSchema.safeParse({ pet_birthday_gift_points: value }).success).toBe(false);
  });
});
