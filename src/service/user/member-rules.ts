import { daysUntil } from '../notification/reminder-rules';

export interface TierRef {
  id: string;
  name: string;
  level: number;
  required_points: number;
}

export interface NextTier extends TierRef {
  points_needed: number;
}

export interface TierProgress {
  next_tier: NextTier | null;
  progress_percent: number;
}

const FULL_PROGRESS = 100;

const clampPercent = (value: number): number => Math.min(FULL_PROGRESS, Math.max(0, value));

/**
 * Progress towards the next tier, measured on seasonal points (the basis of the tier,
 * unlike the spendable balance) from the threshold of the current tier.
 */
export const buildTierProgress = (
  seasonalPoints: number,
  tier: TierRef | null,
  nextTier: TierRef | null,
): TierProgress => {
  if (!nextTier) {
    return { next_tier: null, progress_percent: FULL_PROGRESS };
  }

  const base = tier?.required_points ?? 0;
  const span = nextTier.required_points - base;
  // Equal thresholds leave no span to measure: done once reached, not started before
  const reached = seasonalPoints >= nextTier.required_points;
  const ratio = span > 0 ? (seasonalPoints - base) / span : Number(reached);

  return {
    next_tier: {
      ...nextTier,
      points_needed: Math.max(0, nextTier.required_points - seasonalPoints),
    },
    // Rounded down so 100% only ever means the next tier is reached
    progress_percent: clampPercent(Math.floor(ratio * FULL_PROGRESS)),
  };
};

export type VaccineStatus = 'COMPLETED' | 'UPCOMING' | 'OVERDUE';

export interface VaccineRecordLike {
  vaccine_name: string | null;
  administered_at: Date;
  next_due_date: Date | null;
}

// Records without a name cannot be matched to each other, so each one stands alone
const vaccineKey = (name: string | null, index: number): string => {
  const normalized = (name ?? '').trim().toLowerCase();
  return normalized === '' ? `unnamed:${index}` : normalized;
};

/**
 * Adds the schedule status to vaccine records ordered newest first. Per vaccine, only the
 * newest dose carries a schedule (upcoming or overdue); earlier doses are completed.
 */
export const withVaccineStatus = <T extends VaccineRecordLike>(
  records: readonly T[],
  today: Date,
): Array<T & { status: VaccineStatus }> => {
  const seen = new Set<string>();

  return records.map((record, index) => {
    const key = vaccineKey(record.vaccine_name, index);
    const isNewest = !seen.has(key);
    seen.add(key);

    if (!isNewest || !record.next_due_date) {
      return { ...record, status: 'COMPLETED' };
    }
    const status = daysUntil(record.next_due_date, today) >= 0 ? 'UPCOMING' : 'OVERDUE';
    return { ...record, status };
  });
};

export interface CouponAffordability {
  can_redeem: boolean;
  points_short: number;
}

export const couponAffordability = (pointsCost: number, balance: number): CouponAffordability => ({
  can_redeem: balance >= pointsCost,
  points_short: Math.max(0, pointsCost - balance),
});
