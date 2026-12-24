import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { IGlobalPaginationDto } from '../../../common/dto/pagination.dto';
import { buildPagination } from '../../../common/helpers/pagination';
import { containsInsensitive } from '../../../common/helpers/filters';
import { CGetUserCouponsDto, UserCouponItem } from '../dto/get-coupons.dto';
import { GROOMING_REWARD_COUPON_ID } from '../../../common/loyalty/grooming-stamp';
import { couponAffordability } from '../member-rules';

export const JGetUserCouponsJob = async (
  prisma: PrismaService,
  userId: string,
  query: CGetUserCouponsDto,
): Promise<{ data: UserCouponItem[]; pagination: IGlobalPaginationDto }> => {
  try {
    const { page, limit, sort_by, sort_order, search, redeemable_only } = query;

    // No membership means no balance: coupons are still listed, none can be redeemed
    const membership = await prisma.membership.findFirst({
      where: { userId, users: { deleted_at: null } },
      select: { points: true },
    });
    const balance = membership?.points ?? 0;

    const where: Prisma.couponWhereInput = {
      // Coupons the admin switched off are neither listed nor redeemable
      is_active: true,
      // The free grooming reward is only ever issued by the stamp card
      id: { not: GROOMING_REWARD_COUPON_ID },
      ...(redeemable_only ? { points_cost: { lte: balance } } : {}),
      ...(search
        ? {
            OR: [
              { title: containsInsensitive(search) },
              { description: containsInsensitive(search) },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.coupon.findMany({
        where,
        // points_cost and title are not unique, so id keeps the pages stable
        orderBy: [{ [sort_by]: sort_order }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.coupon.count({ where }),
    ]);

    const data = rows.map(({ id, title, description, points_cost }) => ({
      id,
      title,
      description,
      points_cost,
      ...couponAffordability(points_cost, balance),
    }));

    return { data, pagination: buildPagination(page, limit, total) };
  } catch (error) {
    console.error('Error in JGetUserCouponsJob:', error);
    throw error;
  }
};
