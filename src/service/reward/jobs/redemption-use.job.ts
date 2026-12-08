import { ConflictException, NotFoundException } from '@nestjs/common';
import { RedemptionStatus } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedemptionItem } from '../dto/redeem.dto';
import { REDEMPTION_INCLUDE } from './redemption-list.job';

// Marks a voucher as used at the cashier. The status is part of the update condition, so two
// cashiers pressing the button at once cannot both succeed.
export const JUseRedemptionJob = async (
  prisma: PrismaService,
  redemptionId: string,
  adminId: string,
): Promise<RedemptionItem> => {
  try {
    const { count } = await prisma.redemption_history.updateMany({
      where: { id: redemptionId, status: RedemptionStatus.ACTIVE, code: { not: null } },
      data: { status: RedemptionStatus.USED, used_at: new Date(), used_by: adminId },
    });

    if (count === 0) {
      const existing = await prisma.redemption_history.findUnique({
        where: { id: redemptionId },
        select: { status: true, code: true },
      });
      // Redemptions from before vouchers existed have no code and cannot be used at the cashier
      if (!existing || existing.code === null) {
        throw new NotFoundException('Redemption not found');
      }
      throw new ConflictException('Coupon has already been used');
    }

    return await prisma.redemption_history.findUniqueOrThrow({
      where: { id: redemptionId },
      include: REDEMPTION_INCLUDE,
    });
  } catch (error) {
    console.error('Error in JUseRedemptionJob:', error);
    throw error;
  }
};
