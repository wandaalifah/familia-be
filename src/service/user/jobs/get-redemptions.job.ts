import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { IGlobalPaginationDto } from '../../../common/dto/pagination.dto';
import { buildPagination } from '../../../common/helpers/pagination';
import { CGetUserRedemptionsDto, UserRedemptionItem } from '../dto/get-redemptions.dto';

export const JGetUserRedemptionsJob = async (
  prisma: PrismaService,
  userId: string,
  query: CGetUserRedemptionsDto,
): Promise<{ data: UserRedemptionItem[]; pagination: IGlobalPaginationDto }> => {
  try {
    const { page, limit, status } = query;

    const where: Prisma.redemption_historyWhereInput = {
      userId,
      // Redemptions made before vouchers existed have no code to show at the cashier
      code: { not: null },
      ...(status ? { status } : {}),
    };

    const [data, total] = await Promise.all([
      prisma.redemption_history.findMany({
        where,
        // id breaks ties so rows with the same time never repeat or vanish between pages
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          code: true,
          status: true,
          points_spent: true,
          created_at: true,
          used_at: true,
          expires_at: true,
          coupon: { select: { id: true, title: true, description: true } },
        },
      }),
      prisma.redemption_history.count({ where }),
    ]);

    return { data, pagination: buildPagination(page, limit, total) };
  } catch (error) {
    console.error('Error in JGetUserRedemptionsJob:', error);
    throw error;
  }
};
