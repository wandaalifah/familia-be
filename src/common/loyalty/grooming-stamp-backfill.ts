import { GROOMING_STAMP_TARGET, getStampCycle } from './grooming-stamp';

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
  // Valid (not voided) stamps that already exist
  validStamps: { userId: string; earnedAt: Date }[];
  // Rewards already issued, one per owner per membership year
  rewarded: { userId: string; cycle: number }[];
}

export interface OwnerBackfillPlan {
  userId: string;
  // Records to stamp, oldest first so the reward lands on the true 6th grooming
  recordIds: string[];
  // Membership years that reach the target and have no reward yet
  rewardCycles: number[];
}

export interface BackfillPlan {
  owners: OwnerBackfillPlan[];
  totals: {
    groomingRecords: number;
    alreadyStamped: number;
    ownerWithoutMembership: number;
    beforeMembership: number;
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
    beforeMembership: 0,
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
    if (!getStampCycle(since, record.administeredAt)) {
      totals.beforeMembership += 1;
      continue;
    }
    pending.set(record.userId, [...(pending.get(record.userId) ?? []), record]);
  }

  const rewarded = new Set(input.rewarded.map((r) => `${r.userId}:${r.cycle}`));

  const owners = [...pending.entries()].map(
    ([userId, records]): OwnerBackfillPlan => {
      const since = input.memberSince.get(userId) as Date;
      const ordered = [...records].sort(
        (a, b) =>
          a.administeredAt.getTime() - b.administeredAt.getTime() ||
          a.id.localeCompare(b.id),
      );
      const perCycle = new Map<number, number>();
      const add = (at: Date) => {
        const cycle = getStampCycle(since, at);
        if (cycle)
          perCycle.set(cycle.index, (perCycle.get(cycle.index) ?? 0) + 1);
      };
      input.validStamps
        .filter((s) => s.userId === userId)
        .forEach((s) => add(s.earnedAt));
      ordered.forEach((r) => add(r.administeredAt));
      const rewardCycles = [...perCycle.entries()]
        .filter(
          ([cycle, count]) =>
            count >= GROOMING_STAMP_TARGET &&
            !rewarded.has(`${userId}:${cycle}`),
        )
        .map(([cycle]) => cycle)
        .sort((x, y) => x - y);
      return { userId, recordIds: ordered.map((r) => r.id), rewardCycles };
    },
  );

  totals.stampsToCreate = owners.reduce(
    (sum, owner) => sum + owner.recordIds.length,
    0,
  );
  totals.ownersAffected = owners.length;
  totals.rewardsToIssue = owners.reduce(
    (sum, owner) => sum + owner.rewardCycles.length,
    0,
  );
  return { owners, totals };
};
