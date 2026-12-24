import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { GroomingStampSource, RedemptionStatus } from '@prisma/client';

const NOTE_MAX_LENGTH = 500;
const noteSchema = z.string().trim().min(1).max(NOTE_MAX_LENGTH);

// Admin adds a stamp by hand (e.g. a grooming that was not entered as a record)
export const createManualStampSchema = z.object({
  userId: z.uuid(),
  // Defaults to now; must not be before the owner's membership started
  earned_at: z.iso.datetime().optional(),
  // Why it was added; kept for the audit trail
  note: noteSchema,
});

export const voidStampSchema = z.object({ note: noteSchema });

export class CCreateManualStampDto extends createZodDto(
  createManualStampSchema,
) {}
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
  // The membership year (1 = first year) this free grooming was earned in
  cycle: number;
  code: string | null;
  // EXPIRED = still ACTIVE in the database but past expires_at
  status: RedemptionStatus | 'EXPIRED';
  issued_at: Date;
  used_at: Date | null;
  // Redeem before this moment (6 months after the voucher was issued)
  expires_at: Date | null;
}

export interface StampProgress {
  target: number;
  // The running membership year, 1 for the first; null when the owner has no membership
  cycle: number | null;
  // Valid stamps of this year, capped at the target
  count: number;
  remaining: number;
  // This year's card; ends where the next year's card begins. Null without a membership
  window: { start: Date; end: Date } | null;
  // Null until this year's 6th stamp is in
  reward: StampReward | null;
  // Free groomings from earlier years that are still waiting to be used
  unused_rewards: StampReward[];
  stamps: StampItem[];
}
