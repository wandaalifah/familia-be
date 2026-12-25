import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { JRedeemRewardJob } from '../../reward/jobs/redeem.job';
import { UserRedeemCouponResponse } from '../dto/get-coupons.dto';

const REDEMPTION_SELECT = {
  id: true,
  code: true,
  status: true,
  points_spent: true,
  created_at: true,
  couponId: true,
  coupon: { select: { id: true, title: true, points_cost: true } },
} satisfies Prisma.redemption_historySelect;

const isDuplicateKey = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002' &&
  String(error.meta?.target).includes('idempotency_key');

const findByKey = (prisma: PrismaService, userId: string, key: string) =>
  prisma.redemption_history.findUnique({
    where: { userId_idempotency_key: { userId, idempotency_key: key } },
    select: REDEMPTION_SELECT,
  });

// A repeated attempt gets the voucher it already made, with the balance as it is now.
const replay = async (
  prisma: PrismaService,
  userId: string,
  couponId: string,
  existing: Prisma.redemption_historyGetPayload<{ select: typeof REDEMPTION_SELECT }>,
): Promise<UserRedeemCouponResponse> => {
  if (existing.couponId !== couponId) {
    throw new ConflictException('This request key was already used for another coupon');
  }
  const membership = await prisma.membership.findFirst({
    where: { userId },
    select: { points: true, seasonal_points: true },
  });

  return {
    // A redemption made through this endpoint always has its code
    redemption: { ...existing, code: existing.code as string },
    balance: { points: membership?.points ?? 0, seasonal_points: membership?.seasonal_points ?? 0 },
  };
};

// Same atomic redemption as the admin-assisted one, but always for the signed-in user.
// The price comes from the coupon on the server, never from the request. The key makes the
// request safe to repeat: a double click or a retry cannot spend the points twice.
export const JRedeemUserCouponJob = async (
  prisma: PrismaService,
  userId: string,
  couponId: string,
  idempotencyKey: string,
): Promise<UserRedeemCouponResponse> => {
  try {
    const existing = await findByKey(prisma, userId, idempotencyKey);
    if (existing) return await replay(prisma, userId, couponId, existing);

    try {
      const { redemption, balance } = await JRedeemRewardJob(
        prisma,
        couponId,
        { userId },
        idempotencyKey,
      );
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
      // Two requests with the same key arrived together: the database let only one through
      // (its transaction, with the points deduction, rolled back). Answer with the winner.
      if (!isDuplicateKey(error)) throw error;
      const winner = await findByKey(prisma, userId, idempotencyKey);
      if (!winner) throw error;
      return await replay(prisma, userId, couponId, winner);
    }
  } catch (error) {
    console.error('Error in JRedeemUserCouponJob:', error);
    throw error;
  }
};
