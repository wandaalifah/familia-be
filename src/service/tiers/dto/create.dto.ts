import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { Prisma } from '@prisma/client';

export const createTierSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  level: z.coerce.number().int().min(0),
  required_points: z.coerce.number().int().min(0).default(0),
  benefits: z.array(z.record(z.string(), z.unknown())).optional(),
  // Points given on a pet's birthday; null removes the gift
  pet_birthday_gift_points: z.number().int().positive().nullable().optional(),
});

export class CCreateTierDto extends createZodDto(createTierSchema) {}

export type CreateTierResponse = Prisma.tiersGetPayload<{}>;
