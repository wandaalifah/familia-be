import { BadRequestException, NotFoundException } from '@nestjs/common';
import { GroomingStampSource } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import {
  getStampCycle,
  issueGroomingRewardIfEarned,
} from '../../../common/loyalty/grooming-stamp';
import { CCreateManualStampDto, StampItem } from '../dto/stamp.dto';

// Adds a stamp by hand. It follows the same rules as an automatic one (dated from the
// membership start onwards) and can trigger that year's reward, in the same transaction.
export const JCreateManualStampJob = async (
  prisma: PrismaService,
  adminId: string,
  body: CCreateManualStampDto,
): Promise<StampItem & { reward_issued: boolean }> => {
  try {
    const now = new Date();
    const earnedAt = body.earned_at ? new Date(body.earned_at) : now;
    if (earnedAt > now) {
      throw new BadRequestException('earned_at must not be in the future');
    }

    return await prisma.$transaction(async (tx) => {
      const membership = await tx.membership.findFirst({
        where: { userId: body.userId, users: { deleted_at: null } },
        select: { created_at: true },
      });
      if (!membership) {
        throw new NotFoundException('Membership not found for this customer');
      }
      const cycle = getStampCycle(membership.created_at, earnedAt);
      if (!cycle) {
        throw new BadRequestException(
          'earned_at must not be before the membership started',
        );
      }

      const stamp = await tx.grooming_stamp.create({
        data: {
          userId: body.userId,
          source: GroomingStampSource.MANUAL,
          earned_at: earnedAt,
          note: body.note,
          created_by: adminId,
        },
        select: {
          id: true,
          earned_at: true,
          source: true,
          note: true,
          voided_at: true,
        },
      });

      const rewardIssued = await issueGroomingRewardIfEarned(
        tx,
        body.userId,
        cycle,
      );
      return { ...stamp, reward_issued: rewardIssued };
    });
  } catch (error) {
    console.error('Error in JCreateManualStampJob:', error);
    throw error;
  }
};
