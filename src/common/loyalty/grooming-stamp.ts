import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { GroomingStampSource, MedicalRecordType, Prisma } from '@prisma/client';

dayjs.extend(utc);
dayjs.extend(timezone);

// Stamps needed for the one-time free grooming
export const GROOMING_STAMP_TARGET = 6;
const STAMP_TIME_ZONE = 'Asia/Jakarta';
const AUTO_VOID_NOTE = 'Record is no longer a counted grooming record';

export interface StampWindow {
  start: Date;
  // Exclusive: the start of the membership anniversary day
  end: Date;
}

// The first year of membership, in whole Jakarta calendar days, so a grooming done on the
// day the member joined still counts however early in the day it was recorded.
export const getStampWindow = (memberSince: Date): StampWindow => {
  const start = dayjs(memberSince).tz(STAMP_TIME_ZONE).startOf('day');
  return { start: start.toDate(), end: start.add(1, 'year').toDate() };
};

export const isWithinStampWindow = (earnedAt: Date, memberSince: Date): boolean => {
  const { start, end } = getStampWindow(memberSince);
  return earnedAt >= start && earnedAt < end;
};

export interface GroomingStampRecord {
  medicalHistoryId: string;
  userId: string;
  type: MedicalRecordType;
  administeredAt: Date;
}

// Keeps the stamp of one medical record in step with the record, inside the caller's
// transaction. Safe to call after every create or update: it is idempotent per record.
//  - a GROOMING record inside its owner's first membership year has exactly one stamp;
//  - anything else (other type, outside the window, no membership) has none that counts;
//  - a stamp an admin voided by hand is never revived.
export const syncGroomingStamp = async (
  tx: Prisma.TransactionClient,
  record: GroomingStampRecord,
): Promise<void> => {
  const { medicalHistoryId, userId, type, administeredAt } = record;

  const [existing, membership] = await Promise.all([
    tx.grooming_stamp.findUnique({ where: { medical_historyId: medicalHistoryId } }),
    tx.membership.findUnique({ where: { userId }, select: { created_at: true } }),
  ]);

  const counts =
    type === MedicalRecordType.GROOMING &&
    membership !== null &&
    isWithinStampWindow(administeredAt, membership.created_at);

  if (!counts) {
    if (existing && !existing.voided_at) {
      await tx.grooming_stamp.update({
        where: { id: existing.id },
        data: { voided_at: new Date(), note: AUTO_VOID_NOTE },
      });
    }
    return;
  }

  if (existing?.voided_by) return;

  await tx.grooming_stamp.upsert({
    where: { medical_historyId: medicalHistoryId },
    create: {
      userId,
      medical_historyId: medicalHistoryId,
      source: GroomingStampSource.RECORD,
      earned_at: administeredAt,
    },
    // The owner changes when the record moves to another owner's pet
    update: { userId, earned_at: administeredAt, voided_at: null, note: null },
  });
};

export const countValidStamps = (tx: Prisma.TransactionClient, userId: string): Promise<number> =>
  tx.grooming_stamp.count({ where: { userId, voided_at: null } });
