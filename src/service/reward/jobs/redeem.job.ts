import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PointTransactionType } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { applyPointsChange, PointsChangeResult } from '../../../common/loyalty/points-ledger';
import { CRedeemRewardDto, RedemptionItem } from '../dto/redeem.dto';
import { GROOMING_REWARD_COUPON_ID } from '../../../common/loyalty/grooming-stamp';
import { issueUniqueCode } from '../issue-redemption-code';

export interface RedeemRewardResponse {
  // A redemption made now always has its voucher code
  redemption: Omit<RedemptionItem, 'code'> & { code: string };
  balance: Pick<PointsChangeResult, 'points' | 'seasonal_points'>;
}

// One atomic transaction covering the voucher, the points deduction (rolled back if the
// balance is insufficient) and the ledger entry. The voucher starts ACTIVE: the customer shows
// its code at the cashier, where an admin marks it USED.
export const JRedeemRewardJob = async (
  prisma: PrismaService,
  couponId: string,
  body: CRedeemRewardDto,
  idempotencyKey?: string,
): Promise<RedeemRewardResponse> => {
  try {
    return await prisma.$transaction(async (tx) => {
      const coupon = await tx.coupon.findUnique({ where: { id: couponId } });
      if (!coupon) {
        throw new NotFoundException('Coupon not found');
      }
      // The free grooming is only ever issued by the stamp card, never bought with points
      if (coupon.id === GROOMING_REWARD_COUPON_ID || !coupon.is_active) {
        throw new BadRequestException('Coupon is not available');
      }

      const membership = await tx.membership.findFirst({
        where: { userId: body.userId, users: { deleted_at: null } },
        select: { id: true },
      });
      if (!membership) {
        throw new NotFoundException('Membership not found for this customer');
      }

      const code = await issueUniqueCode(tx);
      const redemption = await tx.redemption_history.create({
        data: {
          userId: body.userId,
          couponId,
          points_spent: coupon.points_cost,
          code,
          ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
        },
        include: {
          users: {
            select: { id: true, email: true, phone: true, first_name: true, last_name: true },
          },
          coupon: { select: { id: true, title: true, points_cost: true } },
        },
      });

      const change = await applyPointsChange(tx, {
        membershipId: membership.id,
        amount: -coupon.points_cost,
        type: PointTransactionType.REDEEMED,
        description: `Redeemed coupon: ${coupon.title}`,
        referenceId: redemption.id,
      });

      return {
        redemption: { ...redemption, code },
        balance: { points: change.points, seasonal_points: change.seasonal_points },
      };
    });
  } catch (error) {
    console.error('Error in JRedeemRewardJob:', error);
    throw error;
  }
};
