import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { Prisma } from '@prisma/client';

export const updateTierSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  level: z.coerce.number().int().min(0).optional(),
  required_points: z.coerce.number().int().min(0).optional(),
  benefits: z.array(z.record(z.string(), z.unknown())).optional(),
  // Points given on a pet's birthday; null removes the gift
  pet_birthday_gift_points: z.number().int().positive().nullable().optional(),
  // Re-evaluate every member's tier after this update
  resync_members: z.boolean().default(false),
});

export class CUpdateTierDto extends createZodDto(updateTierSchema) {}

export type UpdateTierResponse = Prisma.tiersGetPayload<{}>;
