import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';

const MAX_TITLE_LENGTH = 150;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_SELECTED_RECIPIENTS = 1000;

export const createNotificationSchema = z
  .object({
    title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
    message: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
    // Date and time, ISO 8601 ending in Z. For "send now" the client sends the current time
    scheduled_at: z.iso.datetime(),
    // Explicit on purpose: a missing userIds must never turn into "send to everyone"
    recipient_mode: z.enum(['SELECTED', 'ALL']),
    userIds: z
      .array(z.string().min(1))
      .min(1)
      .max(MAX_SELECTED_RECIPIENTS)
      .refine((ids) => new Set(ids).size === ids.length, 'userIds must not repeat')
      .optional(),
  })
  .superRefine((data, ctx) => {
    if ((data.recipient_mode === 'SELECTED') !== Boolean(data.userIds)) {
      ctx.addIssue({
        code: 'custom',
        path: ['userIds'],
        message: 'userIds is required for SELECTED and not allowed for ALL',
      });
    }
  });

export class CCreateNotificationDto extends createZodDto(createNotificationSchema) {}

export interface CreateNotificationResponse {
  broadcast_id: string;
  recipients: number;
  scheduled_at: Date;
}
