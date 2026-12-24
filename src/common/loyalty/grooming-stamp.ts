import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { GroomingStampSource, MedicalRecordType, Prisma } from '@prisma/client';
import { issueUniqueCode } from '../../service/reward/issue-redemption-code';

dayjs.extend(utc);
dayjs.extend(timezone);

// Stamps needed for the one-time free grooming
export const GROOMING_STAMP_TARGET = 6;
// Fixed id of the coupon behind the reward. It is inactive and free, so it never shows up in the
// member's coupon shop; redeem.job refuses it even if an admin switches it on.
export const GROOMING_REWARD_COUPON_ID = 'grooming-stamp-reward';
const REWARD_COUPON_TITLE = 'Gratis 1x Grooming';
const REWARD_COUPON_DESCRIPTION = 'Hadiah setelah mengumpulkan 6 stamp grooming di tahun pertama keanggotaan';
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

  await issueGroomingRewardIfEarned(tx, userId);
};

export const countValidStamps = (tx: Prisma.TransactionClient, userId: string): Promise<number> =>
  tx.grooming_stamp.count({ where: { userId, voided_at: null } });

// Hands the owner the free grooming once the 6th valid stamp is in. It is a voucher in
// redemption_history (code, ACTIVE then USED at the cashier, no expiry). Once per owner ever:
// the unique userId on grooming_stamp_reward decides, and voiding stamps later does not take
// it back. Returns whether a reward was issued by this call.
export const issueGroomingRewardIfEarned = async (
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<boolean> => {
  // Two transactions stamping the same owner at once cannot see each other's uncommitted stamp,
  // so both could count 5 and neither issue. Taking this row lock first makes the second one
  // wait until the first commits, then count 6.
  await tx.$queryRaw`SELECT id FROM membership WHERE "userId" = ${userId} FOR UPDATE`;

  if ((await countValidStamps(tx, userId)) < GROOMING_STAMP_TARGET) return false;

  const issued = await tx.grooming_stamp_reward.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (issued) return false;

  await tx.coupon.upsert({
    where: { id: GROOMING_REWARD_COUPON_ID },
    create: {
      id: GROOMING_REWARD_COUPON_ID,
      title: REWARD_COUPON_TITLE,
      description: REWARD_COUPON_DESCRIPTION,
      points_cost: 0,
      is_active: false,
    },
    update: {},
  });

  const code = await issueUniqueCode(tx);
  const redemption = await tx.redemption_history.create({
    data: { userId, couponId: GROOMING_REWARD_COUPON_ID, points_spent: 0, code },
    select: { id: true },
  });

  // A concurrent request may have issued it between the check and here: skipDuplicates makes
  // the loser a no-op instead of aborting the transaction, and it drops its extra voucher.
  const { count } = await tx.grooming_stamp_reward.createMany({
    data: [{ userId, redemptionId: redemption.id }],
    skipDuplicates: true,
  });
  if (count === 0) {
    await tx.redemption_history.delete({ where: { id: redemption.id } });
    return false;
  }
  return true;
};
