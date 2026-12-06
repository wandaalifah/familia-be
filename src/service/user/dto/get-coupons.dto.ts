import { z } from 'zod';
import { RedemptionStatus } from '@prisma/client';
import { createZodDto } from 'nestjs-zod';
import { globalPaginationQuerySchema } from '../../../common/dto/pagination.dto';

// Query strings arrive as text, so parse 'true' / 'false' explicitly
const booleanQuerySchema = z.enum(['true', 'false']).transform((value) => value === 'true');

export const getUserCouponsSchema = globalPaginationQuerySchema.extend({
  // 12 fits the card grid of the portal (3 columns)
  limit: z.coerce.number().int().min(1).max(100).default(12),
  sort_by: z.enum(['points_cost', 'title', 'created_at']).default('points_cost'),
  sort_order: z.enum(['asc', 'desc']).default('asc'),
  // Matches title and description
  search: z.string().trim().min(1).optional(),
  // Only coupons the current balance covers
  redeemable_only: booleanQuerySchema.optional(),
});

export class CGetUserCouponsDto extends createZodDto(getUserCouponsSchema) {}

export interface UserCouponItem {
  id: string;
  title: string;
  description: string | null;
  points_cost: number;
  can_redeem: boolean;
  points_short: number;
}

export interface UserRedeemCouponResponse {
  redemption: {
    id: string;
    /** Shown at the cashier, where an admin marks the coupon as used. */
    code: string;
    status: RedemptionStatus;
    points_spent: number;
    created_at: Date;
    couponId: string;
    coupon: { id: string; title: string; points_cost: number };
  };
  balance: { points: number; seasonal_points: number };
}
