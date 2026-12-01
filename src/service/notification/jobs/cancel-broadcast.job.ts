import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';

export const JCancelBroadcastJob = async (
  prisma: PrismaService,
  broadcastId: string,
): Promise<{ broadcast_id: string; cancelled: number }> => {
  try {
    // The time condition is part of the delete, so a delivered notification is never removed
    const { count } = await prisma.notification_history.deleteMany({
      where: { broadcast_id: broadcastId, scheduled_at: { gt: new Date() } },
    });

    if (count === 0) {
      const existing = await prisma.notification_history.count({
        where: { broadcast_id: broadcastId },
      });
      if (existing === 0) {
        throw new NotFoundException('Broadcast not found');
      }
      throw new BadRequestException('Broadcast was already sent and cannot be cancelled');
    }

    return { broadcast_id: broadcastId, cancelled: count };
  } catch (error) {
    console.error('Error in JCancelBroadcastJob:', error);
    throw error;
  }
};
