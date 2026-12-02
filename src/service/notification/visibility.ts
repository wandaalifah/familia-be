import { Prisma } from '@prisma/client';

// Automatic reminders have no scheduled_at and are visible at once. Manual ones are
// stored right away but must stay hidden from the customer until they are due.
export const dueNotificationWhere = (
  now: Date = new Date(),
): Prisma.notification_historyWhereInput => ({
  OR: [{ scheduled_at: null }, { scheduled_at: { lte: now } }],
});
