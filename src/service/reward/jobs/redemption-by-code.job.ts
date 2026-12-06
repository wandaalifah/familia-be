import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { RedemptionItem } from '../dto/redeem.dto';
import { normalizeRedemptionCode } from '../redemption-code';
import { REDEMPTION_INCLUDE } from './redemption-list.job';

// What the cashier sees after typing the code: the coupon, the customer and its status
export const JGetRedemptionByCodeJob = async (
  prisma: PrismaService,
  code: string,
): Promise<RedemptionItem> => {
  try {
    const redemption = await prisma.redemption_history.findUnique({
      where: { code: normalizeRedemptionCode(code) },
      include: REDEMPTION_INCLUDE,
    });

    if (!redemption) {
      throw new NotFoundException('Coupon code not found');
    }

    return redemption;
  } catch (error) {
    console.error('Error in JGetRedemptionByCodeJob:', error);
    throw error;
  }
};
