import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { GROOMING_STAMP_TARGET, getStampWindow } from '../../../common/loyalty/grooming-stamp';
import { StampItem, StampProgress } from '../dto/stamp.dto';

interface ProgressOptions {
  // Admins also see voided stamps and their notes
  forAdmin?: boolean;
  // Admin lookups of an unknown owner are a 404; members always get their own card
  requireMembership?: boolean;
}

export const JGetStampProgressJob = async (
  prisma: PrismaService,
  userId: string,
  { forAdmin = false, requireMembership = false }: ProgressOptions = {},
): Promise<StampProgress> => {
  try {
    const membership = await prisma.membership.findFirst({
      where: { userId, users: { deleted_at: null } },
      select: { created_at: true },
    });
    if (!membership && requireMembership) {
      throw new NotFoundException('Membership not found for this customer');
    }

    const [stamps, reward] = await Promise.all([
      prisma.grooming_stamp.findMany({
        where: { userId, ...(forAdmin ? {} : { voided_at: null }) },
        orderBy: [{ earned_at: 'asc' }, { id: 'asc' }],
        select: { id: true, earned_at: true, source: true, note: true, voided_at: true },
      }),
      prisma.grooming_stamp_reward.findUnique({
        where: { userId },
        select: {
          issued_at: true,
          redemption: { select: { id: true, code: true, status: true, used_at: true } },
        },
      }),
    ]);

    const valid = stamps.filter((stamp) => !stamp.voided_at).length;
    const window = membership ? getStampWindow(membership.created_at) : null;
    const now = new Date();

    const items: StampItem[] = stamps.map(({ id, earned_at, source, note, voided_at }) => ({
      id,
      earned_at,
      source,
      ...(forAdmin ? { note, voided_at } : {}),
    }));

    return {
      target: GROOMING_STAMP_TARGET,
      count: Math.min(valid, GROOMING_STAMP_TARGET),
      remaining: Math.max(GROOMING_STAMP_TARGET - valid, 0),
      window: window ? { ...window, is_open: now >= window.start && now < window.end } : null,
      reward: reward
        ? {
            redemption_id: reward.redemption.id,
            code: reward.redemption.code,
            status: reward.redemption.status,
            issued_at: reward.issued_at,
            used_at: reward.redemption.used_at,
          }
        : null,
      stamps: items,
    };
  } catch (error) {
    console.error('Error in JGetStampProgressJob:', error);
    throw error;
  }
};
