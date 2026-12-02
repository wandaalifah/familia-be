import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { NotificationCategory, Role } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CCreateNotificationDto, CreateNotificationResponse } from '../dto/create.dto';
import { startOfReminderDay } from '../reminder-rules';

// Absorbs request latency and small clock differences on "send now"
const PAST_TOLERANCE_MS = 5 * 60 * 1000;

const findRecipientIds = async (
  prisma: PrismaService,
  userIds: string[] | undefined,
): Promise<string[]> => {
  const customers = await prisma.users.findMany({
    where: {
      role: Role.CUSTOMER,
      deleted_at: null,
      ...(userIds ? { id: { in: userIds } } : {}),
    },
    select: { id: true },
  });
  const found = customers.map((customer) => customer.id);

  const invalid = userIds?.filter((id) => !found.includes(id)) ?? [];
  if (invalid.length > 0) {
    throw new BadRequestException(`Not active customers: ${invalid.join(', ')}`);
  }
  if (found.length === 0) {
    throw new BadRequestException('There are no active customers to notify');
  }
  return found;
};

// One row per recipient, written in a single statement. "ALL" means the customers
// who are active now; people who register later do not receive it.
export const JCreateNotificationJob = async (
  prisma: PrismaService,
  body: CCreateNotificationDto,
): Promise<CreateNotificationResponse> => {
  try {
    const scheduledAt = new Date(body.scheduled_at);
    if (scheduledAt.getTime() < Date.now() - PAST_TOLERANCE_MS) {
      throw new BadRequestException('scheduled_at must not be in the past');
    }

    const recipientIds = await findRecipientIds(prisma, body.userIds);
    const broadcastId = randomUUID();

    const { count } = await prisma.notification_history.createMany({
      data: recipientIds.map((userId) => ({
        userId,
        category: NotificationCategory.MANUAL,
        title: body.title,
        message: body.message,
        broadcast_id: broadcastId,
        scheduled_at: scheduledAt,
        // created_at drives ordering and the "sent date" filter, so it is the delivery time
        created_at: scheduledAt,
        target_due_date: startOfReminderDay(scheduledAt),
      })),
    });

    return { broadcast_id: broadcastId, recipients: count, scheduled_at: scheduledAt };
  } catch (error) {
    console.error('Error in JCreateNotificationJob:', error);
    throw error;
  }
};
