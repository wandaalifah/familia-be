import { MedicalRecordType, NotificationCategory } from '@prisma/client';
import {
  daysUntil,
  DayWindow,
  formatDate,
  PlannedNotification,
  startOfReminderDay,
} from './reminder-rules';

// H-3 until the due day, so a missed cron run can still catch up
export const FOLLOW_UP_WINDOW: DayWindow = { minDays: 0, maxDays: 3 };

export const FOLLOW_UP_RECORD_TYPES: MedicalRecordType[] = [
  MedicalRecordType.RAWAT_JALAN,
  MedicalRecordType.RAWAT_INAP,
  MedicalRecordType.GROOMING,
];

export interface FollowUpRecordRow {
  id?: string;
  petId: string;
  petName: string;
  userId: string;
  type: MedicalRecordType;
  administeredAt: Date;
  nextDueDate: Date | null;
  dischargedAt: Date | null;
}

export const latestOf = (rows: FollowUpRecordRow[]): FollowUpRecordRow | undefined =>
  rows.reduce<FollowUpRecordRow | undefined>(
    (latest, row) => (!latest || row.administeredAt > latest.administeredAt ? row : latest),
    undefined,
  );

const ofType = (rows: FollowUpRecordRow[], ...types: MedicalRecordType[]) =>
  rows.filter((row) => types.includes(row.type));

// Only the newest clinical visit counts: coming back replaces the earlier control date
export const outpatientSchedule = (rows: FollowUpRecordRow[]): FollowUpRecordRow | undefined => {
  const latest = latestOf(
    ofType(rows, MedicalRecordType.RAWAT_JALAN, MedicalRecordType.RAWAT_INAP),
  );
  return latest?.type === MedicalRecordType.RAWAT_JALAN ? latest : undefined;
};

// A stay has one record per daily report, so a later report of the same stay must not
// erase a control date. It applies once the pet is home, until the pet comes back.
export const postInpatientSchedule = (rows: FollowUpRecordRow[]): FollowUpRecordRow | undefined => {
  const inpatientRows = ofType(rows, MedicalRecordType.RAWAT_INAP);
  const source = latestOf(inpatientRows.filter((row) => row.nextDueDate !== null));
  if (!source) return undefined;

  const dischargedAt = inpatientRows
    .map((row) => row.dischargedAt)
    .filter((date): date is Date => date !== null && daysUntil(date, source.administeredAt) >= 0)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  if (!dischargedAt) return undefined; // still admitted

  const cameBackAsOutpatient = ofType(rows, MedicalRecordType.RAWAT_JALAN).some(
    (row) => row.administeredAt > source.administeredAt,
  );
  const wasAdmittedAgain = inpatientRows.some(
    (row) => daysUntil(row.administeredAt, dischargedAt) > 0,
  );
  return cameBackAsOutpatient || wasAdmittedAgain ? undefined : source;
};

export const groomingSchedule = (rows: FollowUpRecordRow[]): FollowUpRecordRow | undefined =>
  latestOf(ofType(rows, MedicalRecordType.GROOMING));

const REMINDERS = [
  {
    category: NotificationCategory.OUTPATIENT_CONTROL,
    findSchedule: outpatientSchedule,
    title: (petName: string) => `Jadwal kontrol ${petName}`,
    message: (petName: string, date: string) =>
      `${petName} dijadwalkan kontrol kembali pada ${date}.`,
  },
  {
    category: NotificationCategory.POST_INPATIENT_CONTROL,
    findSchedule: postInpatientSchedule,
    title: (petName: string) => `Kontrol setelah rawat inap ${petName}`,
    message: (petName: string, date: string) =>
      `${petName} dijadwalkan kontrol setelah rawat inap pada ${date}.`,
  },
  {
    category: NotificationCategory.GROOMING_REMINDER,
    findSchedule: groomingSchedule,
    title: (petName: string) => `Waktunya grooming ${petName}`,
    message: (petName: string, date: string) =>
      `${petName} disarankan grooming lagi pada ${date}.`,
  },
];

const groupByPet = (rows: FollowUpRecordRow[]): FollowUpRecordRow[][] => {
  const byPet = new Map<string, FollowUpRecordRow[]>();
  for (const row of rows) {
    byPet.set(row.petId, [...(byPet.get(row.petId) ?? []), row]);
  }
  return [...byPet.values()];
};

// `rows` must be the full follow-up history of each pet, so replaced dates can be detected
export const planFollowUpReminders = (
  rows: FollowUpRecordRow[],
  today: Date,
): PlannedNotification[] =>
  groupByPet(rows).flatMap((petRows) =>
    REMINDERS.flatMap(({ category, findSchedule, title, message }) => {
      const schedule = findSchedule(petRows);
      if (!schedule?.nextDueDate) return [];

      const days = daysUntil(schedule.nextDueDate, today);
      if (days < FOLLOW_UP_WINDOW.minDays || days > FOLLOW_UP_WINDOW.maxDays) return [];

      const targetDueDate = startOfReminderDay(schedule.nextDueDate);
      return [
        {
          petId: schedule.petId,
          userId: schedule.userId,
          category,
          target_due_date: targetDueDate,
          title: title(schedule.petName),
          message: message(schedule.petName, formatDate(targetDueDate)),
        },
      ];
    }),
  );
