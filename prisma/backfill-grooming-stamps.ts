import 'dotenv/config';
import { MedicalRecordType } from '@prisma/client';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { syncGroomingStamp } from '../src/common/loyalty/grooming-stamp';
import {
  BackfillPlan,
  planGroomingBackfill,
} from '../src/common/loyalty/grooming-stamp-backfill';

// Stamps the GROOMING records that existed before the stamp card did.
//   npm run backfill:grooming-stamps              dry run: prints what would change, writes nothing
//   npm run backfill:grooming-stamps -- --apply   writes the stamps and issues the due rewards
// Safe to run twice: records that already have a stamp are never touched.

const APPLY = process.argv.includes('--apply');

const loadPlan = async (prisma: PrismaService): Promise<BackfillPlan> => {
  const [records, memberships, stamps, rewards] = await Promise.all([
    prisma.medical_history.findMany({
      where: {
        type: MedicalRecordType.GROOMING,
        pet: { users: { deleted_at: null } },
      },
      select: {
        id: true,
        administered_at: true,
        pet: { select: { userId: true } },
      },
    }),
    prisma.membership.findMany({ select: { userId: true, created_at: true } }),
    prisma.grooming_stamp.findMany({
      select: {
        userId: true,
        medical_historyId: true,
        voided_at: true,
        earned_at: true,
      },
    }),
    prisma.grooming_stamp_reward.findMany({
      select: { userId: true, cycle: true },
    }),
  ]);

  return planGroomingBackfill({
    records: records.map((r) => ({
      id: r.id,
      userId: r.pet.userId,
      administeredAt: r.administered_at,
    })),
    memberSince: new Map(memberships.map((m) => [m.userId, m.created_at])),
    stampedRecordIds: new Set(
      stamps.flatMap((s) => (s.medical_historyId ? [s.medical_historyId] : [])),
    ),
    validStamps: stamps
      .filter((s) => !s.voided_at)
      .map((s) => ({ userId: s.userId, earnedAt: s.earned_at })),
    rewarded: rewards,
  });
};

// One transaction per owner, oldest record first, so the reward lands on the true 6th grooming
// and one owner failing cannot undo the others.
const applyPlan = async (
  prisma: PrismaService,
  plan: BackfillPlan,
): Promise<number> => {
  let failed = 0;
  for (const owner of plan.owners) {
    try {
      await prisma.$transaction(async (tx) => {
        const records = await tx.medical_history.findMany({
          where: { id: { in: owner.recordIds } },
          select: { id: true, type: true, administered_at: true },
        });
        const byId = new Map(records.map((r) => [r.id, r]));
        for (const id of owner.recordIds) {
          const record = byId.get(id);
          if (!record) continue;
          await syncGroomingStamp(tx, {
            medicalHistoryId: record.id,
            userId: owner.userId,
            type: record.type,
            administeredAt: record.administered_at,
          });
        }
      });
    } catch (error) {
      failed += 1;
      console.error(`Owner ${owner.userId} failed:`, (error as Error).message);
    }
  }
  return failed;
};

async function main() {
  const prisma = new PrismaService();
  try {
    const plan = await loadPlan(prisma);
    console.log(APPLY ? 'MODE: APPLY' : 'MODE: DRY RUN (nothing is written)');
    console.table(plan.totals);

    if (!APPLY) {
      const rewarded = plan.owners
        .filter((o) => o.rewardCycles.length)
        .map((o) => `${o.userId} (year ${o.rewardCycles.join(', ')})`);
      console.log(
        rewarded.length
          ? `Owners who would get the reward:\n  ${rewarded.join('\n  ')}`
          : 'No owner would get the reward.',
      );
      console.log('Re-run with --apply to write these changes.');
      return;
    }

    const failed = await applyPlan(prisma, plan);
    console.log(
      failed === 0
        ? 'Done.'
        : `Done with ${failed} owner(s) failed; re-run to retry them.`,
    );
    process.exitCode = failed === 0 ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
