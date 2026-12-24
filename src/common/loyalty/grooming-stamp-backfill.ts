import { GROOMING_STAMP_TARGET, isWithinStampWindow } from './grooming-stamp';

export interface BackfillRecord {
  id: string;
  userId: string;
  administeredAt: Date;
}

export interface BackfillInput {
  // Every GROOMING record, with the owner of its pet
  records: BackfillRecord[];
  // membership.created_at per owner; owners without one are skipped
  memberSince: Map<string, Date>;
  // Records that already have a stamp row, voided or not: left exactly as they are
  stampedRecordIds: Set<string>;
  // Valid (not voided) stamps each owner already has
  validStampsByOwner: Map<string, number>;
  // Owners who already got the one-time reward
  rewardedOwners: Set<string>;
}

export interface OwnerBackfillPlan {
  userId: string;
  // Records to stamp, oldest first so the reward lands on the true 6th grooming
  recordIds: string[];
  validAfter: number;
  willIssueReward: boolean;
}

export interface BackfillPlan {
  owners: OwnerBackfillPlan[];
  totals: {
    groomingRecords: number;
    alreadyStamped: number;
    ownerWithoutMembership: number;
    outsideWindow: number;
    stampsToCreate: number;
    ownersAffected: number;
    rewardsToIssue: number;
  };
}

// Pure planning step of the backfill: decides what would be written without touching the database
export const planGroomingBackfill = (input: BackfillInput): BackfillPlan => {
  const totals = {
    groomingRecords: input.records.length,
    alreadyStamped: 0,
    ownerWithoutMembership: 0,
    outsideWindow: 0,
    stampsToCreate: 0,
    ownersAffected: 0,
    rewardsToIssue: 0,
  };
  const pending = new Map<string, BackfillRecord[]>();

  for (const record of input.records) {
    if (input.stampedRecordIds.has(record.id)) {
      totals.alreadyStamped += 1;
      continue;
    }
    const since = input.memberSince.get(record.userId);
    if (!since) {
      totals.ownerWithoutMembership += 1;
      continue;
    }
    if (!isWithinStampWindow(record.administeredAt, since)) {
      totals.outsideWindow += 1;
      continue;
    }
    pending.set(record.userId, [...(pending.get(record.userId) ?? []), record]);
  }

  const owners = [...pending.entries()].map(([userId, records]): OwnerBackfillPlan => {
    const ordered = [...records].sort(
      (a, b) => a.administeredAt.getTime() - b.administeredAt.getTime() || a.id.localeCompare(b.id),
    );
    const validAfter = (input.validStampsByOwner.get(userId) ?? 0) + ordered.length;
    return {
      userId,
      recordIds: ordered.map((record) => record.id),
      validAfter,
      willIssueReward: !input.rewardedOwners.has(userId) && validAfter >= GROOMING_STAMP_TARGET,
    };
  });

  totals.stampsToCreate = owners.reduce((sum, owner) => sum + owner.recordIds.length, 0);
  totals.ownersAffected = owners.length;
  totals.rewardsToIssue = owners.filter((owner) => owner.willIssueReward).length;
  return { owners, totals };
};
