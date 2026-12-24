import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { GroomingStampSource, RedemptionStatus } from '@prisma/client';

const NOTE_MAX_LENGTH = 500;
const noteSchema = z.string().trim().min(1).max(NOTE_MAX_LENGTH);

// Admin adds a stamp by hand (e.g. a grooming that was not entered as a record)
export const createManualStampSchema = z.object({
  userId: z.uuid(),
  // Defaults to now; must fall inside the owner's first membership year
  earned_at: z.iso.datetime().optional(),
  // Why it was added; kept for the audit trail
  note: noteSchema,
});

export const voidStampSchema = z.object({ note: noteSchema });

export class CCreateManualStampDto extends createZodDto(createManualStampSchema) {}
export class CVoidStampDto extends createZodDto(voidStampSchema) {}

export interface StampItem {
  id: string;
  earned_at: Date;
  source: GroomingStampSource;
  // Admin view only
  note?: string | null;
  voided_at?: Date | null;
}

export interface StampReward {
  redemption_id: string;
  code: string | null;
  status: RedemptionStatus;
  issued_at: Date;
  used_at: Date | null;
}

export interface StampProgress {
  target: number;
  // Valid stamps, capped at the target
  count: number;
  remaining: number;
  // Null when the owner has no membership
  window: { start: Date; end: Date; is_open: boolean } | null;
  // Null until the 6th stamp is in
  reward: StampReward | null;
  stamps: StampItem[];
}
