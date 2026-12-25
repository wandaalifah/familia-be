import { MedicalRecordType, NotificationCategory } from '@prisma/client';
import { describeDueReminder, PetReminderHistory } from './due-reminder-status';

const NOW = new Date('2026-12-25T03:00:00.000Z');
const day = (offset: number) => new Date(NOW.getTime() + offset * 86400000);
const empty: PetReminderHistory = {
  vaccines: [],
  dewormings: [],
  followUps: [],
};

const groomingRow = (
  id: string,
  administeredOffset: number,
  dueOffset: number,
) => ({
  id,
  petId: 'p1',
  petName: 'Mochi',
  userId: 'u1',
  type: MedicalRecordType.GROOMING,
  administeredAt: day(administeredOffset),
  nextDueDate: day(dueOffset),
  dischargedAt: null,
});

describe('describeDueReminder', () => {
  it('schedules a grooming reminder 3 days before the due date', () => {
    const row = groomingRow('g1', -3, 20);
    const result = describeDueReminder(
      {
        id: 'g1',
        petId: 'p1',
        type: row.type,
        administeredAt: row.administeredAt,
        nextDueDate: row.nextDueDate!,
      },
      { ...empty, followUps: [row] },
      [],
      NOW,
    );
    expect(result.status).toBe('SCHEDULED');
    expect(result.notify_from!.getTime()).toBeLessThan(day(18).getTime());
  });

  it('flags MISSED when the window is open but nothing was created', () => {
    const row = groomingRow('g1', -10, 1);
    const result = describeDueReminder(
      {
        id: 'g1',
        petId: 'p1',
        type: row.type,
        administeredAt: row.administeredAt,
        nextDueDate: row.nextDueDate!,
      },
      { ...empty, followUps: [row] },
      [],
      NOW,
    );
    expect(result.status).toBe('MISSED');
  });

  it('reports SENT when a notification exists for the due day', () => {
    const row = groomingRow('g1', -10, 1);
    const result = describeDueReminder(
      {
        id: 'g1',
        petId: 'p1',
        type: row.type,
        administeredAt: row.administeredAt,
        nextDueDate: row.nextDueDate!,
      },
      { ...empty, followUps: [row] },
      [
        {
          petId: 'p1',
          category: NotificationCategory.GROOMING_REMINDER,
          targetDueDate: row.nextDueDate!,
        },
      ],
      NOW,
    );
    expect(result.status).toBe('SENT');
  });

  it('reports NOT_SENT / SUPERSEDED when a newer grooming replaced it', () => {
    const old = groomingRow('g1', -10, 1);
    const newer = groomingRow('g2', -1, 29);
    const result = describeDueReminder(
      {
        id: 'g1',
        petId: 'p1',
        type: old.type,
        administeredAt: old.administeredAt,
        nextDueDate: old.nextDueDate!,
      },
      { ...empty, followUps: [old, newer] },
      [],
      NOW,
    );
    expect(result).toEqual({
      status: 'NOT_SENT',
      notify_from: null,
      reason: 'SUPERSEDED',
    });
  });

  it('reports STILL_ADMITTED for an inpatient not yet discharged', () => {
    const row = {
      ...groomingRow('i1', -2, 5),
      type: MedicalRecordType.RAWAT_INAP,
    };
    const result = describeDueReminder(
      {
        id: 'i1',
        petId: 'p1',
        type: row.type,
        administeredAt: row.administeredAt,
        nextDueDate: row.nextDueDate!,
      },
      { ...empty, followUps: [row] },
      [],
      NOW,
    );
    expect(result).toEqual({
      status: 'NOT_SENT',
      notify_from: null,
      reason: 'STILL_ADMITTED',
    });
  });

  it('starts the deworming routine reminder 30 days after administration', () => {
    const administeredAt = day(-23);
    const result = describeDueReminder(
      {
        id: 'd1',
        petId: 'p1',
        type: MedicalRecordType.DEWORMING,
        administeredAt,
        nextDueDate: day(7),
      },
      {
        ...empty,
        dewormings: [
          {
            id: 'd1',
            petId: 'p1',
            petName: 'Mochi',
            userId: 'u1',
            administeredAt,
          },
        ],
      },
      [],
      NOW,
    );
    expect(result.status).toBe('SCHEDULED');
  });
});
