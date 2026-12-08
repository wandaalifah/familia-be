import { PrismaService } from '../../../common/prisma/prisma.service';
import { CCreateRewardDto, CreateRewardResponse } from '../dto/create.dto';

export const JCreateRewardJob = async (
  prisma: PrismaService,
  body: CCreateRewardDto,
): Promise<CreateRewardResponse> => {
  try {
    const { title, description, points_cost, is_active } = body;

    const reward = await prisma.coupon.create({
      data: {
        title,
        description,
        points_cost,
        // Left out when not given, so the column default (active) applies
        ...(is_active === undefined ? {} : { is_active }),
      },
    });

    return reward;
  } catch (error) {
    console.error('Error in JCreateRewardJob:', error);
    throw error;
  }
};
