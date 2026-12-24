import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { RedemptionStatus } from '@prisma/client';
import { globalPaginationQuerySchema } from '../../../common/dto/pagination.dto';

export const getUserRedemptionsSchema = globalPaginationQuerySchema.extend({
  // ACTIVE = still to be shown at the cashier, USED = already used
  status: z.enum(RedemptionStatus).optional(),
});

export class CGetUserRedemptionsDto extends createZodDto(getUserRedemptionsSchema) {}

/** A coupon the customer redeemed: the code is what the cashier asks for. */
export interface UserRedemptionItem {
  id: string;
  code: string | null;
  status: RedemptionStatus;
  points_spent: number;
  created_at: Date;
  used_at: Date | null;
  expires_at: Date | null;
  coupon: { id: string; title: string; description: string | null };
}
