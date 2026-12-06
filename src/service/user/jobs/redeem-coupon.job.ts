import { PrismaService } from '../../../common/prisma/prisma.service';
import { JRedeemRewardJob } from '../../reward/jobs/redeem.job';
import { UserRedeemCouponResponse } from '../dto/get-coupons.dto';

// Same atomic redemption as the admin-assisted one, but always for the signed-in user.
// The price comes from the coupon on the server, never from the request.
export const JRedeemUserCouponJob = async (
  prisma: PrismaService,
  userId: string,
  couponId: string,
): Promise<UserRedeemCouponResponse> => {
  try {
    const { redemption, balance } = await JRedeemRewardJob(prisma, couponId, { userId });

    return {
      redemption: {
        id: redemption.id,
        code: redemption.code,
        status: redemption.status,
        points_spent: redemption.points_spent,
        created_at: redemption.created_at,
        couponId: redemption.couponId,
        coupon: redemption.coupon,
      },
      balance,
    };
  } catch (error) {
    console.error('Error in JRedeemUserCouponJob:', error);
    throw error;
  }
};
