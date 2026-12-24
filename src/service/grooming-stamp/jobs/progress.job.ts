import { NotFoundException } from '@nestjs/common';
import { RedemptionStatus } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import {
  GROOMING_STAMP_TARGET,
  getStampCycle,
} from '../../../common/loyalty/grooming-stamp';
import { StampItem, StampProgress, StampReward } from '../dto/stamp.dto';

interface ProgressOptions {
  // Admins also see voided stamps and their notes
  forAdmin?: boolean;
  // Admin lookups of an unknown owner are a 404; members always get their own card
  requireMembership?: boolean;
}

type RewardRow = {
  cycle: number;
  issued_at: Date;
  redemption: {
    id: string;
    code: string | null;
    status: RedemptionStatus;
    used_at: Date | null;
    expires_at: Date | null;
  };
};

const isExpired = (row: RewardRow, now: Date): boolean =>
  row.redemption.status === RedemptionStatus.ACTIVE &&
  row.redemption.expires_at !== null &&
  row.redemption.expires_at <= now;

const toReward = (row: RewardRow, now: Date): StampReward => ({
  redemption_id: row.redemption.id,
  cycle: row.cycle,
  code: row.redemption.code,
  status: isExpired(row, now) ? 'EXPIRED' : row.redemption.status,
  expires_at: row.redemption.expires_at,
  issued_at: row.issued_at,
  used_at: row.redemption.used_at,
});

// The card of the membership year that is running now, plus any free grooming from an earlier
// year that has not been used yet (they stay valid for 6 months, so they carry over until then).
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

    const now = new Date();
    const cycle = membership ? getStampCycle(membership.created_at, now) : null;

    const [stamps, rewards] = await Promise.all([
      prisma.grooming_stamp.findMany({
        take: cycle ? undefined : 0,
        where: {
          userId,
          ...(cycle ? { earned_at: { gte: cycle.start, lt: cycle.end } } : {}),
          ...(forAdmin ? {} : { voided_at: null }),
        },
        orderBy: [{ earned_at: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          earned_at: true,
          source: true,
          note: true,
          voided_at: true,
        },
      }),
      prisma.grooming_stamp_reward.findMany({
        where: { userId },
        orderBy: { cycle: 'desc' },
        select: {
          cycle: true,
          issued_at: true,
          redemption: {
            select: {
              id: true,
              code: true,
              status: true,
              used_at: true,
              expires_at: true,
            },
          },
        },
      }),
    ]);

    const valid = stamps.filter((stamp) => !stamp.voided_at).length;
    const current = cycle
      ? rewards.find((row) => row.cycle === cycle.index)
      : undefined;
    const carriedOver = rewards.filter(
      (row) =>
        row.cycle !== cycle?.index &&
        row.redemption.status === RedemptionStatus.ACTIVE &&
        !isExpired(row, now),
    );

    const items: StampItem[] = stamps.map(
      ({ id, earned_at, source, note, voided_at }) => ({
        id,
        earned_at,
        source,
        ...(forAdmin ? { note, voided_at } : {}),
      }),
    );

    return {
      target: GROOMING_STAMP_TARGET,
      cycle: cycle?.index ?? null,
      count: Math.min(valid, GROOMING_STAMP_TARGET),
      remaining: Math.max(GROOMING_STAMP_TARGET - valid, 0),
      window: cycle ? { start: cycle.start, end: cycle.end } : null,
      reward: current ? toReward(current, now) : null,
      unused_rewards: carriedOver.map((row) => toReward(row, now)),
      stamps: items,
    };
  } catch (error) {
    console.error('Error in JGetStampProgressJob:', error);
    throw error;
  }
};
