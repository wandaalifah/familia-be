import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { buildPointsSummary } from '../../points/jobs/list.job';
import { UserPointsSummary } from '../dto/get-points-summary.dto';
import { buildTierProgress } from '../member-rules';

// Below the lowest level: the next tier of a member without a tier is the lowest one
const NO_TIER_LEVEL = -1;

export const JGetUserPointsSummaryJob = async (
  prisma: PrismaService,
  userId: string,
): Promise<UserPointsSummary> => {
  try {
    const membership = await prisma.membership.findFirst({
      where: { userId, users: { deleted_at: null } },
      select: {
        id: true,
        points: true,
        seasonal_points: true,
        created_at: true,
        tiers: {
          select: {
            id: true,
            name: true,
            description: true,
            level: true,
            benefits: true,
            required_points: true,
          },
        },
      },
    });

    if (!membership) {
      throw new NotFoundException('Membership not found');
    }

    const [nextTier, ledger] = await Promise.all([
      prisma.tiers.findFirst({
        where: { level: { gt: membership.tiers?.level ?? NO_TIER_LEVEL } },
        orderBy: { level: 'asc' },
        select: { id: true, name: true, level: true, required_points: true },
      }),
      prisma.points_history.groupBy({
        by: ['type'],
        where: { membershipId: membership.id },
        _sum: { amount: true },
      }),
    ]);

    const progress = buildTierProgress(membership.seasonal_points, membership.tiers, nextTier);

    return {
      points: membership.points,
      seasonal_points: membership.seasonal_points,
      member_since: membership.created_at,
      tier: membership.tiers,
      ...progress,
      summary: buildPointsSummary(
        ledger.map((group) => ({ type: group.type, sum: group._sum.amount ?? 0 })),
      ),
    };
  } catch (error) {
    console.error('Error in JGetUserPointsSummaryJob:', error);
    throw error;
  }
};
