import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { GroomingStampSource, MedicalRecordType, Prisma } from '@prisma/client';
import { issueUniqueCode } from '../../service/reward/issue-redemption-code';

dayjs.extend(utc);
dayjs.extend(timezone);

// Stamps needed for the free grooming of one membership year
export const GROOMING_STAMP_TARGET = 6;
// Fixed id of the coupon behind the reward. It is inactive and free, so it never shows up in the
// member's coupon shop; redeem.job refuses it even if an admin switches it on.
export const GROOMING_REWARD_COUPON_ID = 'grooming-stamp-reward';
// The free grooming must be redeemed within this many months of being issued
export const GROOMING_REWARD_VALID_MONTHS = 6;
const REWARD_COUPON_TITLE = 'Gratis 1x Grooming';
const REWARD_COUPON_DESCRIPTION =
  'Hadiah setelah mengumpulkan 6 stamp grooming dalam satu tahun keanggotaan';
const STAMP_TIME_ZONE = 'Asia/Jakarta';
const AUTO_VOID_NOTE = 'Record is no longer a counted grooming record';

// One stamp card: a membership year. The first card starts the day the owner joined and a new
// one opens on every anniversary, each with its own 6 stamps and its own free grooming.
export interface StampCycle {
  // 1 for the first membership year
  index: number;
  start: Date;
  // Exclusive: the start of the next anniversary day
  end: Date;
}

// Whole Jakarta calendar days, so a grooming done on the day the member joined still counts
// however early in the day it was recorded. Null before the membership started.
export const getStampCycle = (
  memberSince: Date,
  at: Date,
): StampCycle | null => {
  const first = dayjs(memberSince).tz(STAMP_TIME_ZONE).startOf('day');
  const when = dayjs(at).tz(STAMP_TIME_ZONE);
  if (when.isBefore(first)) return null;

  // diff() can be off by one around a 29 February start, so settle it against the real bounds
  let years = Math.max(when.diff(first, 'year'), 0);
  while (!when.isBefore(first.add(years + 1, 'year'))) years += 1;
  while (years > 0 && when.isBefore(first.add(years, 'year'))) years -= 1;

  return {
    index: years + 1,
    start: first.add(years, 'year').toDate(),
    end: first.add(years + 1, 'year').toDate(),
  };
};

// A grooming counts from the day the membership started onwards, in whichever year it falls
export const isStampEligible = (earnedAt: Date, memberSince: Date): boolean =>
  getStampCycle(memberSince, earnedAt) !== null;

export interface GroomingStampRecord {
  medicalHistoryId: string;
  userId: string;
  type: MedicalRecordType;
  administeredAt: Date;
}

// Keeps the stamp of one medical record in step with the record, inside the caller's
// transaction. Safe to call after every create or update: it is idempotent per record.
//  - a GROOMING record dated on or after its owner's membership start has exactly one stamp;
//  - anything else (other type, before the membership, no membership) has none that counts;
//  - a stamp an admin voided by hand is never revived.
export const syncGroomingStamp = async (
  tx: Prisma.TransactionClient,
  record: GroomingStampRecord,
): Promise<void> => {
  const { medicalHistoryId, userId, type, administeredAt } = record;

  const [existing, membership] = await Promise.all([
    tx.grooming_stamp.findUnique({
      where: { medical_historyId: medicalHistoryId },
    }),
    tx.membership.findUnique({
      where: { userId },
      select: { created_at: true },
    }),
  ]);

  const counts =
    type === MedicalRecordType.GROOMING &&
    membership !== null &&
    isStampEligible(administeredAt, membership.created_at);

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

  const cycle = getStampCycle(membership.created_at, administeredAt);
  if (cycle) await issueGroomingRewardIfEarned(tx, userId, cycle);
};

// Valid stamps of one card; without a cycle, every valid stamp the owner has
export const countValidStamps = (
  tx: Prisma.TransactionClient,
  userId: string,
  cycle?: Pick<StampCycle, 'start' | 'end'>,
): Promise<number> =>
  tx.grooming_stamp.count({
    where: {
      userId,
      voided_at: null,
      ...(cycle ? { earned_at: { gte: cycle.start, lt: cycle.end } } : {}),
    },
  });

// Hands the owner the free grooming of a membership year once that year's 6th valid stamp is
// in. It is a voucher in redemption_history (code, ACTIVE then USED at the cashier, no expiry).
// One per owner per year: the unique (userId, cycle) on grooming_stamp_reward decides, and
// voiding stamps later does not take it back. Returns whether this call issued a reward.
export const issueGroomingRewardIfEarned = async (
  tx: Prisma.TransactionClient,
  userId: string,
  cycle: StampCycle,
): Promise<boolean> => {
  // Two transactions stamping the same owner at once cannot see each other's uncommitted stamp,
  // so both could count 5 and neither issue. Taking this row lock first makes the second one
  // wait until the first commits, then count 6.
  await tx.$queryRaw`SELECT id FROM membership WHERE "userId" = ${userId} FOR UPDATE`;

  if ((await countValidStamps(tx, userId, cycle)) < GROOMING_STAMP_TARGET)
    return false;

  const issued = await tx.grooming_stamp_reward.findUnique({
    where: { userId_cycle: { userId, cycle: cycle.index } },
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
    // Keeps the wording current for a coupon created by an earlier version
    update: {
      title: REWARD_COUPON_TITLE,
      description: REWARD_COUPON_DESCRIPTION,
    },
  });

  const code = await issueUniqueCode(tx);
  const redemption = await tx.redemption_history.create({
    data: {
      userId,
      couponId: GROOMING_REWARD_COUPON_ID,
      points_spent: 0,
      code,
      expires_at: dayjs().add(GROOMING_REWARD_VALID_MONTHS, 'month').toDate(),
    },
    select: { id: true },
  });

  // A concurrent request may have issued it between the check and here: skipDuplicates makes
  // the loser a no-op instead of aborting the transaction, and it drops its extra voucher.
  const { count } = await tx.grooming_stamp_reward.createMany({
    data: [{ userId, cycle: cycle.index, redemptionId: redemption.id }],
    skipDuplicates: true,
  });
  if (count === 0) {
    await tx.redemption_history.delete({ where: { id: redemption.id } });
    return false;
  }
  return true;
};
