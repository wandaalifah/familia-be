import { BadRequestException } from '@nestjs/common';
import { GROOMING_REWARD_COUPON_ID } from '../../../common/loyalty/grooming-stamp';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CUpdateRewardDto, UpdateRewardResponse } from '../dto/update.dto';

export const JUpdateRewardJob = async (
  prisma: PrismaService,
  id: string,
  body: CUpdateRewardDto,
): Promise<UpdateRewardResponse> => {
  try {
    // Switching this coupon on or changing its cost would expose the free grooming reward
    if (id === GROOMING_REWARD_COUPON_ID) {
      throw new BadRequestException('This coupon is managed by the grooming stamp card');
    }
    const reward = await prisma.coupon.update({
      where: { id },
      data: {
        ...body,
      },
    });

    return reward;
  } catch (error) {
    console.error('Error in JUpdateRewardJob:', error);
    throw error;
  }
};
