import { Prisma } from '@prisma/client';
import { PointsSummary } from '../../points/jobs/list.job';
import { NextTier } from '../member-rules';

export type UserTier = Prisma.tiersGetPayload<{
  select: {
    id: true;
    name: true;
    description: true;
    level: true;
    benefits: true;
    required_points: true;
  };
}>;

export interface UserPointsSummary {
  /** Spendable balance. */
  points: number;
  /** Basis of the tier; unaffected by redeeming coupons. */
  seasonal_points: number;
  member_since: Date;
  tier: UserTier | null;
  next_tier: NextTier | null;
  progress_percent: number;
  summary: PointsSummary;
}
