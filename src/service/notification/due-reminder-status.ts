import { MedicalRecordType, NotificationCategory } from '@prisma/client';
import { ROUTINE_DEWORMING_INTERVAL_DAYS } from '../../common/vaccines/vaccine-schedule';
import {
  FOLLOW_UP_WINDOW,
  FollowUpRecordRow,
  groomingSchedule,
  outpatientSchedule,
  postInpatientSchedule,
} from './follow-up-rules';
import {
  DewormingRecordRow,
  latestVaccineSchedules,
  startOfReminderDay,
  VACCINE_REMINDER_WINDOW,
  VaccineRecordRow,
} from './reminder-rules';

const DAY_MS = 24 * 60 * 60 * 1000;

// SENT: the owner already has the reminder. SCHEDULED: it will be created by a coming daily run.
// MISSED: its window opened on an earlier day but nothing was created (the daily job did not run).
// NOT_SENT: the system will never send one for this record (see `reason`).
export type DueReminderStatus = 'SENT' | 'SCHEDULED' | 'MISSED' | 'NOT_SENT';
// SUPERSEDED: a newer record of the same kind replaced this schedule.
// STILL_ADMITTED: the control date of a hospital stay only counts once the pet is home.
export type DueReminderReason = 'SUPERSEDED' | 'STILL_ADMITTED';

export interface DueReminder {
  status: DueReminderStatus;
  // First day (start of day, Asia/Jakarta) the reminder is created; null when none will be
  notify_from: Date | null;
  reason: DueReminderReason | null;
}

export interface DueRecord {
  id: string;
  petId: string;
  type: MedicalRecordType;
  administeredAt: Date;
  nextDueDate: Date;
}

// Everything the reminder rules look at for ONE pet
export interface PetReminderHistory {
  vaccines: VaccineRecordRow[];
  dewormings: DewormingRecordRow[];
  followUps: FollowUpRecordRow[];
}

export interface SentReminder {
  petId: string;
  category: NotificationCategory;
  targetDueDate: Date;
}

interface Applicable {
  live: boolean;
  category: NotificationCategory;
  target: Date;
  // How many days before the target the window opens
  leadDays: number;
  reason?: DueReminderReason;
}

const sentKey = (petId: string, category: NotificationCategory, target: Date) =>
  `${petId}|${category}|${startOfReminderDay(target).toISOString()}`;

// Mirrors which record each rule in reminder-rules.ts / follow-up-rules.ts reads, so the answer
// shown to admins comes from the same logic that creates the notifications.
const resolve = (
  record: DueRecord,
  history: PetReminderHistory,
): Applicable | null => {
  const target = startOfReminderDay(record.nextDueDate);

  switch (record.type) {
    case MedicalRecordType.VACCINE:
      return {
        live: latestVaccineSchedules(history.vaccines).some(
          (row) => row.id === record.id,
        ),
        category: NotificationCategory.VACCINE_REMINDER,
        target,
        leadDays: VACCINE_REMINDER_WINDOW.maxDays,
        reason: 'SUPERSEDED',
      };
    case MedicalRecordType.DEWORMING: {
      const newest = history.dewormings.reduce<DewormingRecordRow | undefined>(
        (latest, row) =>
          !latest || row.administeredAt > latest.administeredAt ? row : latest,
        undefined,
      );
      return {
        live: newest?.id === record.id,
        category: NotificationCategory.DEWORMING_ROUTINE,
        // The routine reminder is due 30 days after the last deworming and starts on that day
        target: startOfReminderDay(
          new Date(
            record.administeredAt.getTime() +
              ROUTINE_DEWORMING_INTERVAL_DAYS * DAY_MS,
          ),
        ),
        leadDays: 0,
        reason: 'SUPERSEDED',
      };
    }
    case MedicalRecordType.RAWAT_JALAN:
      return {
        live: outpatientSchedule(history.followUps)?.id === record.id,
        category: NotificationCategory.OUTPATIENT_CONTROL,
        target,
        leadDays: FOLLOW_UP_WINDOW.maxDays,
        reason: 'SUPERSEDED',
      };
    case MedicalRecordType.RAWAT_INAP: {
      const live = postInpatientSchedule(history.followUps)?.id === record.id;
      const stillAdmitted = !history.followUps.some(
        (row) =>
          row.type === MedicalRecordType.RAWAT_INAP &&
          row.dischargedAt !== null,
      );
      return {
        live,
        category: NotificationCategory.POST_INPATIENT_CONTROL,
        target,
        leadDays: FOLLOW_UP_WINDOW.maxDays,
        reason: stillAdmitted ? 'STILL_ADMITTED' : 'SUPERSEDED',
      };
    }
    case MedicalRecordType.GROOMING:
      return {
        live: groomingSchedule(history.followUps)?.id === record.id,
        category: NotificationCategory.GROOMING_REMINDER,
        target,
        leadDays: FOLLOW_UP_WINDOW.maxDays,
        reason: 'SUPERSEDED',
      };
    default:
      return null;
  }
};

export const describeDueReminder = (
  record: DueRecord,
  history: PetReminderHistory,
  sent: SentReminder[],
  now: Date = new Date(),
): DueReminder => {
  const applicable = resolve(record, history);
  if (!applicable || !applicable.live) {
    return {
      status: 'NOT_SENT',
      notify_from: null,
      reason: applicable?.reason ?? null,
    };
  }

  const notifyFrom = new Date(
    applicable.target.getTime() - applicable.leadDays * DAY_MS,
  );
  const wasSent = sent.some(
    (item) =>
      sentKey(item.petId, item.category, item.targetDueDate) ===
      sentKey(record.petId, applicable.category, applicable.target),
  );
  if (wasSent) return { status: 'SENT', notify_from: notifyFrom, reason: null };

  const today = startOfReminderDay(now);
  return {
    status: notifyFrom < today ? 'MISSED' : 'SCHEDULED',
    notify_from: notifyFrom,
    reason: null,
  };
};
