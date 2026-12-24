import { MedicalRecordType, NotificationCategory } from '@prisma/client';
import { createMedicalHistorySchema } from '../medical-history/dto/create.dto';
import { JUpdateMedicalHistoryJob } from '../medical-history/jobs/update.job';
import { FollowUpRecordRow, planFollowUpReminders } from './follow-up-rules';
import { JRunRemindersJob } from './jobs/run-reminders.job';
import { startOfReminderDay } from './reminder-rules';

jest.mock('../../common/loyalty/grooming-stamp', () => ({
  syncGroomingStamp: jest.fn().mockResolvedValue(undefined),
}));

const jakarta = (isoDate: string, time = '12:00'): Date => new Date(`${isoDate}T${time}:00+07:00`);

const row = (overrides: Partial<FollowUpRecordRow> = {}): FollowUpRecordRow => ({
  petId: 'pet-1',
  petName: 'Mochi',
  userId: 'user-1',
  type: MedicalRecordType.RAWAT_JALAN,
  administeredAt: jakarta('2026-03-01'),
  nextDueDate: jakarta('2026-03-10'),
  dischargedAt: null,
  ...overrides,
});

const inpatient = (overrides: Partial<FollowUpRecordRow> = {}) =>
  row({ type: MedicalRecordType.RAWAT_INAP, ...overrides });

const grooming = (overrides: Partial<FollowUpRecordRow> = {}) =>
  row({ type: MedicalRecordType.GROOMING, ...overrides });

const planOn = (isoDate: string, rows: FollowUpRecordRow[]) =>
  planFollowUpReminders(rows, startOfReminderDay(jakarta(isoDate)));

const categories = (isoDate: string, rows: FollowUpRecordRow[]) =>
  planOn(isoDate, rows).map((item) => item.category);

describe('follow-up reminder window (H-3)', () => {
  it.each([
    ['2026-03-06', 0], // H-4
    ['2026-03-07', 1], // H-3
    ['2026-03-09', 1], // catch-up after a missed run
    ['2026-03-10', 1], // due day
    ['2026-03-11', 0], // passed
  ])('on %s plans %i reminder(s)', (today, expected) => {
    expect(planOn(today, [row()])).toHaveLength(expected);
  });

  it('uses the due day as the stable key', () => {
    expect(planOn('2026-03-07', [row()])[0]).toMatchObject({
      petId: 'pet-1',
      userId: 'user-1',
      target_due_date: startOfReminderDay(jakarta('2026-03-10')),
    });
  });

  it('ignores records without a next_due_date', () => {
    expect(planOn('2026-03-07', [row({ nextDueDate: null })])).toEqual([]);
  });
});

describe('outpatient control', () => {
  it('reminds with its own category', () => {
    expect(categories('2026-03-07', [row()])).toEqual([NotificationCategory.OUTPATIENT_CONTROL]);
  });

  it.each([MedicalRecordType.RAWAT_JALAN, MedicalRecordType.RAWAT_INAP])(
    'is replaced by a newer %s visit',
    (type) => {
      const newer = row({ type, administeredAt: jakarta('2026-03-05'), nextDueDate: null });

      expect(planOn('2026-03-07', [row(), newer])).toEqual([]);
    },
  );

  it('is not replaced by grooming, or by another pet', () => {
    const rows = [
      row(),
      grooming({ administeredAt: jakarta('2026-03-05'), nextDueDate: null }),
      row({ petId: 'pet-2', administeredAt: jakarta('2026-03-05'), nextDueDate: null }),
    ];

    expect(categories('2026-03-07', rows)).toEqual([NotificationCategory.OUTPATIENT_CONTROL]);
  });
});

describe('control after inpatient stay', () => {
  const discharged = inpatient({ dischargedAt: jakarta('2026-03-03') });

  it('reminds once the pet is home', () => {
    expect(categories('2026-03-07', [discharged])).toEqual([
      NotificationCategory.POST_INPATIENT_CONTROL,
    ]);
  });

  it('stays silent while the pet is still admitted', () => {
    expect(planOn('2026-03-07', [inpatient()])).toEqual([]);
  });

  it('keeps a date entered on an earlier daily report of the same stay', () => {
    const rows = [
      inpatient(),
      inpatient({
        administeredAt: jakarta('2026-03-03'),
        nextDueDate: null,
        dischargedAt: jakarta('2026-03-03'),
      }),
    ];

    expect(categories('2026-03-07', rows)).toEqual([NotificationCategory.POST_INPATIENT_CONTROL]);
  });

  it('uses the latest date when daily reports changed it', () => {
    const rows = [
      inpatient({ nextDueDate: jakarta('2026-03-09') }),
      inpatient({
        administeredAt: jakarta('2026-03-03'),
        nextDueDate: jakarta('2026-03-20'),
        dischargedAt: jakarta('2026-03-03'),
      }),
    ];

    expect(planOn('2026-03-07', rows)).toEqual([]);
  });

  it('is dropped once the pet came back for an outpatient visit', () => {
    const visit = row({ administeredAt: jakarta('2026-03-06'), nextDueDate: null });

    expect(planOn('2026-03-07', [discharged, visit])).toEqual([]);
  });

  it('is dropped when the pet was admitted again', () => {
    const readmitted = inpatient({ administeredAt: jakarta('2026-03-06'), nextDueDate: null });

    expect(planOn('2026-03-07', [discharged, readmitted])).toEqual([]);
  });
});

describe('grooming suggestion', () => {
  it('reminds from the latest grooming record', () => {
    expect(categories('2026-03-07', [grooming()])).toEqual([
      NotificationCategory.GROOMING_REMINDER,
    ]);
  });

  it('is replaced by a newer grooming visit, even one without a next date', () => {
    const newer = grooming({ administeredAt: jakarta('2026-03-05'), nextDueDate: null });

    expect(planOn('2026-03-07', [grooming(), newer])).toEqual([]);
  });

  it('runs independently of clinical visits', () => {
    expect(categories('2026-03-07', [grooming(), row()]).sort()).toEqual([
      NotificationCategory.GROOMING_REMINDER,
      NotificationCategory.OUTPATIENT_CONTROL,
    ]);
  });
});

describe('daily job', () => {
  it('stores follow-up reminders without duplicating them', async () => {
    const stored = {
      petId: 'pet-1',
      type: MedicalRecordType.GROOMING,
      administered_at: jakarta('2026-03-01'),
      next_due_date: jakarta('2026-03-10'),
      discharged_at: null,
      pet: { name: 'Mochi', userId: 'user-1' },
    };
    const findMany = jest.fn().mockImplementation(({ where }) => {
      if (!where.type?.in) return Promise.resolve([]); // vaccine and deworming loaders
      return Promise.resolve([stored]);
    });
    const createMany = jest.fn().mockResolvedValue({ count: 1 });

    const result = await JRunRemindersJob(
      { medical_history: { findMany }, notification_history: { createMany } } as never,
      jakarta('2026-03-07', '08:00'),
    );

    expect(result).toEqual({ planned: 1, created: 1 });
    expect(createMany.mock.calls[0][0]).toMatchObject({
      skipDuplicates: true,
      data: [{ petId: 'pet-1', category: NotificationCategory.GROOMING_REMINDER }],
    });
  });
});

describe('control date after discharge', () => {
  const body = {
    petId: 'pet-1',
    title: 'Rawat inap',
    type: MedicalRecordType.RAWAT_INAP,
    administered_at: '2026-03-01T03:00:00.000Z',
    discharged_at: '2026-03-05T05:00:00.000Z',
  };
  const isValid = (next_due_date: string) =>
    createMedicalHistorySchema.safeParse({ ...body, next_due_date }).success;

  it('must not be before the discharge day on create', () => {
    expect(isValid('2026-03-04T00:00:00.000Z')).toBe(false);
    // Same day, even though the clock time is earlier
    expect(isValid('2026-03-05T00:00:00.000Z')).toBe(true);
    expect(isValid('2026-03-12T00:00:00.000Z')).toBe(true);
  });

  const stored = {
    id: 'mh-1',
    petId: 'pet-1',
    type: MedicalRecordType.RAWAT_INAP,
    vaccine_name: null,
    dose_number: null,
    administered_at: new Date('2026-03-01T03:00:00Z'),
    next_due_date: new Date('2026-03-04T00:00:00Z'),
    discharged_at: null,
    grooming_detail: null,
  };
  const prisma = () => {
    const tx = {
      medical_history: {
        findUnique: jest.fn().mockResolvedValue(stored),
        update: jest.fn().mockResolvedValue(stored),
      },
    };
    return {
      ...tx,
      pet: { findFirst: jest.fn().mockResolvedValue({ species: 'Anjing', userId: 'user-1' }) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
    } as never;
  };

  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it('is checked against the stored date when discharging', async () => {
    await expect(
      JUpdateMedicalHistoryJob(prisma(), 'mh-1', { discharged_at: '2026-03-05T05:00:00.000Z' }),
    ).rejects.toThrow('next_due_date must not be earlier than discharged_at');
  });

  it('does not block unrelated edits of older records', async () => {
    await expect(
      JUpdateMedicalHistoryJob(prisma(), 'mh-1', { title: 'Revisi' }),
    ).resolves.toBeDefined();
  });
});
