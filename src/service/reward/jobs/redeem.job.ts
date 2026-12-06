import { BadRequestException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { PointTransactionType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { applyPointsChange, PointsChangeResult } from '../../../common/loyalty/points-ledger';
import { CRedeemRewardDto, RedemptionItem } from '../dto/redeem.dto';
import { generateRedemptionCode } from '../redemption-code';

export interface RedeemRewardResponse {
  // A redemption made now always has its voucher code
  redemption: Omit<RedemptionItem, 'code'> & { code: string };
  balance: Pick<PointsChangeResult, 'points' | 'seasonal_points'>;
}

const MAX_CODE_ATTEMPTS = 5;

// The code space is huge, so a clash is very unlikely; checking first keeps it from
// aborting the transaction on the unique index.
const issueUniqueCode = async (tx: Prisma.TransactionClient): Promise<string> => {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = generateRedemptionCode();
    const taken = await tx.redemption_history.findUnique({ where: { code }, select: { id: true } });
    if (!taken) return code;
  }
  throw new InternalServerErrorException('Could not generate a unique voucher code, please try again');
};

// One atomic transaction covering the voucher, the points deduction (rolled back if the
// balance is insufficient) and the ledger entry. The voucher starts ACTIVE: the customer shows
// its code at the cashier, where an admin marks it USED.
export const JRedeemRewardJob = async (
  prisma: PrismaService,
  couponId: string,
  body: CRedeemRewardDto,
): Promise<RedeemRewardResponse> => {
  try {
    return await prisma.$transaction(async (tx) => {
      const coupon = await tx.coupon.findUnique({ where: { id: couponId } });
      if (!coupon) {
        throw new NotFoundException('Coupon not found');
      }
      if (!coupon.is_active) {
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
        data: { userId: body.userId, couponId, points_spent: coupon.points_cost, code },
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
