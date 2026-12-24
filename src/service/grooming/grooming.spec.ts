import { NotFoundException } from '@nestjs/common';
import { MedicalRecordType } from '@prisma/client';
import { createMedicalHistorySchema } from '../medical-history/dto/create.dto';
import { updateMedicalHistorySchema } from '../medical-history/dto/update.dto';
import { JUpdateMedicalHistoryJob } from '../medical-history/jobs/update.job';
import { GROOMING_OPTIONS, groomingDetailSchema } from './dto/grooming-detail.dto';
import { JGetGroomingReportDetailJob } from './jobs/report-detail.job';
import { JGetGroomingReportListJob } from './jobs/report-list.job';

jest.mock('../../common/loyalty/grooming-stamp', () => ({
  syncGroomingStamp: jest.fn().mockResolvedValue(undefined),
}));

const report = {
  groomer_name: 'Rina',
  grade: 5,
  mood: 4,
  ears: ['HAIRY', 'WAXY'],
  coat: ['SILKY_SMOOTH'],
  eyes: ['PERFECT'],
  nails: ['LONG'],
  teeth: ['LITTLE_TARTAR'],
  treatments: ['BATH', 'NAIL_TRIMMING'],
};

const isValid = (overrides: Record<string, unknown>) =>
  groomingDetailSchema.safeParse({ ...report, ...overrides }).success;

describe('groomingDetailSchema', () => {
  it('accepts several ticks in one checklist', () => {
    expect(isValid({})).toBe(true);
  });

  it.each(['grade', 'mood'])('keeps %s a whole number from 1 to 5', (field) => {
    expect([1, 5].every((value) => isValid({ [field]: value }))).toBe(true);
    expect([0, 6, 2.5].some((value) => isValid({ [field]: value }))).toBe(false);
  });

  it.each([
    ['ears', ['CLEAN', 'DIRTY']],
    ['coat', ['SILKY_SMOOTH', 'MATTED']],
    ['eyes', ['PERFECT', 'GOOPY']],
    ['nails', ['PERFECT', 'SHARP']],
    ['teeth', ['PERFECT', 'SEE_VET']],
  ])('rejects combining the all-good tick with others in %s', (field, values) => {
    expect(isValid({ [field]: values })).toBe(false);
  });

  it('rejects unknown and duplicated ticks', () => {
    expect(isValid({ ears: ['FLUFFY'] })).toBe(false);
    expect(isValid({ treatments: ['BATH', 'BATH'] })).toBe(false);
  });

  it.each([
    ['nails', 'nails_other'],
    ['treatments', 'treatment_other'],
  ])('pairs OTHER in %s with %s', (list, text) => {
    expect(isValid({ [list]: ['OTHER'] })).toBe(false);
    expect(isValid({ [list]: ['OTHER'], [text]: 'detail' })).toBe(true);
    expect(isValid({ [text]: 'detail' })).toBe(false);
  });

  it('defaults unticked checklists to empty so a full replacement clears them', () => {
    const parsed = groomingDetailSchema.parse({ groomer_name: 'Rina', grade: 3, mood: 3 });

    expect(parsed).toMatchObject({
      ears: [],
      treatments: [],
      nails_other: null,
      treatment_other: null,
      recommended_interval_weeks: null,
    });
  });

  it('lists every checklist option once for the frontend', () => {
    expect(GROOMING_OPTIONS.ears.map((option) => option.value)).toEqual([
      'CLEAN',
      'HAIRY',
      'WAXY',
      'DIRTY',
      'SEE_VET',
    ]);
    expect(GROOMING_OPTIONS.treatments).toHaveLength(9);
  });
});

describe('medical record with a grooming report', () => {
  const base = {
    petId: 'pet-1',
    title: 'Grooming',
    administered_at: '2026-12-01T03:00:00.000Z',
    grooming: report,
  };

  it('is accepted only for GROOMING records', () => {
    expect(createMedicalHistorySchema.safeParse({ ...base, type: 'GROOMING' }).success).toBe(true);
    expect(createMedicalHistorySchema.safeParse({ ...base, type: 'RAWAT_JALAN' }).success).toBe(
      false,
    );
  });

  const stored = (overrides: Record<string, unknown> = {}) => ({
    id: 'mh-1',
    petId: 'pet-1',
    type: MedicalRecordType.GROOMING,
    vaccine_name: null,
    dose_number: null,
    administered_at: new Date('2026-12-01T00:00:00Z'),
    next_due_date: null,
    discharged_at: null,
    grooming_detail: null,
    ...overrides,
  });

  const runUpdate = async (record: object, body: object) => {
    const update = jest.fn().mockResolvedValue(record);
    const tx = { medical_history: { findUnique: jest.fn().mockResolvedValue(record), update } };
    const prisma = {
      ...tx,
      pet: { findFirst: jest.fn().mockResolvedValue({ species: 'Anjing', userId: 'user-1' }) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
    };
    await JUpdateMedicalHistoryJob(prisma as never, 'mh-1', updateMedicalHistorySchema.parse(body));
    return update.mock.calls[0][0].data;
  };

  it('creates or replaces the report on update', async () => {
    const data = await runUpdate(stored(), { grooming: report });
    const parsed = groomingDetailSchema.parse(report);

    expect(data.grooming_detail).toEqual({ upsert: { create: parsed, update: parsed } });
    expect(data).not.toHaveProperty('grooming');
  });

  it('removes the report when the record stops being GROOMING', async () => {
    const data = await runUpdate(stored({ grooming_detail: { id: 'gd-1' } }), {
      type: 'RAWAT_JALAN',
    });

    expect(data.grooming_detail).toEqual({ delete: true });
  });

  it('leaves the report alone when the update does not mention it', async () => {
    const data = await runUpdate(stored({ grooming_detail: { id: 'gd-1' } }), { title: 'New' });

    expect(data).not.toHaveProperty('grooming_detail');
  });

  it('rejects a report on a non-GROOMING record', async () => {
    await expect(
      runUpdate(stored({ type: MedicalRecordType.RAWAT_JALAN }), { grooming: report }),
    ).rejects.toThrow('grooming is only allowed when type is GROOMING');
  });
});

describe('customer grooming reports', () => {
  const record = {
    id: 'mh-1',
    petId: 'pet-1',
    administered_at: new Date('2026-12-01T03:00:00Z'),
    next_due_date: new Date('2026-12-29T00:00:00Z'),
    notes: 'Brush daily',
    pet: { name: 'Milo' },
    grooming_detail: {
      ...groomingDetailSchema.parse(report),
      id: 'gd-1',
      medical_historyId: 'mh-1',
    },
  };
  const ownedBy = (userId: string) => ({
    type: MedicalRecordType.GROOMING,
    grooming_detail: { isNot: null },
    pet: { userId, deleted_at: null },
  });

  it('returns the report card fields, limited to the signed-in owner', async () => {
    const findMany = jest.fn().mockResolvedValue([record]);
    const count = jest.fn().mockResolvedValue(1);

    const result = await JGetGroomingReportListJob(
      { medical_history: { findMany, count } } as never,
      'user-1',
      { page: 1, limit: 10 },
    );

    expect(findMany.mock.calls[0][0].where).toEqual(ownedBy('user-1'));
    expect(count.mock.calls[0][0].where).toEqual(ownedBy('user-1'));
    expect(result.data[0]).toEqual({
      id: 'mh-1',
      pet_id: 'pet-1',
      pet_name: 'Milo',
      groomer_name: 'Rina',
      date: record.administered_at,
      grade: 5,
      mood: 4,
      conditions: {
        ears: ['HAIRY', 'WAXY'],
        coat: ['SILKY_SMOOTH'],
        eyes: ['PERFECT'],
        nails: ['LONG'],
        nails_other: null,
        teeth: ['LITTLE_TARTAR'],
      },
      treatments: ['BATH', 'NAIL_TRIMMING'],
      treatment_other: null,
      recommended_interval_weeks: null,
      next_appointment: record.next_due_date,
      notes: 'Brush daily',
    });
  });

  it('can narrow the list to one pet without dropping the owner check', async () => {
    const findMany = jest.fn().mockResolvedValue([]);

    await JGetGroomingReportListJob(
      { medical_history: { findMany, count: jest.fn().mockResolvedValue(0) } } as never,
      'user-1',
      { page: 1, limit: 10, petId: 'pet-9' },
    );

    expect(findMany.mock.calls[0][0].where).toEqual({ ...ownedBy('user-1'), petId: 'pet-9' });
  });

  it("answers 404 for another customer's report", async () => {
    const findFirst = jest.fn().mockResolvedValue(null);

    await expect(
      JGetGroomingReportDetailJob({ medical_history: { findFirst } } as never, 'user-2', 'mh-1'),
    ).rejects.toThrow(NotFoundException);
    expect(findFirst.mock.calls[0][0].where).toEqual({ id: 'mh-1', ...ownedBy('user-2') });
  });
});
