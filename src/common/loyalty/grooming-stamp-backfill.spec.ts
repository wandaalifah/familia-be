import {
  BackfillInput,
  BackfillRecord,
  planGroomingBackfill,
} from './grooming-stamp-backfill';

const MEMBER_SINCE = new Date('2026-01-01T00:00:00Z');
const record = (id: string, userId: string, date: string): BackfillRecord => ({
  id,
  userId,
  administeredAt: new Date(date),
});
const input = (overrides: Partial<BackfillInput> = {}): BackfillInput => ({
  records: [],
  memberSince: new Map([['u1', MEMBER_SINCE]]),
  stampedRecordIds: new Set(),
  validStamps: [],
  rewarded: [],
  ...overrides,
});
const sixRecords = (userId = 'u1') =>
  ['01', '02', '03', '04', '05', '06'].map((m) =>
    record(`r${m}`, userId, `2026-${m}-10T00:00:00Z`),
  );

describe('planGroomingBackfill', () => {
  it('stamps records inside the first year and plans the reward on the 6th', () => {
    const plan = planGroomingBackfill(input({ records: sixRecords() }));

    expect(plan.totals).toMatchObject({
      stampsToCreate: 6,
      ownersAffected: 1,
      rewardsToIssue: 1,
    });
    expect(plan.owners[0].rewardCycles).toEqual([1]);
  });

  it('orders the records oldest first', () => {
    const plan = planGroomingBackfill(
      input({ records: [...sixRecords()].reverse() }),
    );

    expect(plan.owners[0].recordIds).toEqual([
      'r01',
      'r02',
      'r03',
      'r04',
      'r05',
      'r06',
    ]);
  });

  it('does not plan a reward for 5 stamps', () => {
    const plan = planGroomingBackfill(
      input({ records: sixRecords().slice(0, 5) }),
    );

    expect(plan.totals.rewardsToIssue).toBe(0);
  });

  it('counts the stamps an owner already has towards the 6th', () => {
    const plan = planGroomingBackfill(
      input({
        records: sixRecords().slice(0, 2),
        validStamps: ['01', '02', '03', '04'].map((m) => ({
          userId: 'u1',
          earnedAt: new Date(`2026-${m}-20T00:00:00Z`),
        })),
      }),
    );

    expect(plan.owners[0].rewardCycles).toEqual([1]);
  });

  it('never plans a second reward for a year that already has one', () => {
    const plan = planGroomingBackfill(
      input({ records: sixRecords(), rewarded: [{ userId: 'u1', cycle: 1 }] }),
    );

    expect(plan.totals).toMatchObject({ stampsToCreate: 6, rewardsToIssue: 0 });
  });

  it('leaves records that already have a stamp (even a voided one) alone', () => {
    const plan = planGroomingBackfill(
      input({ records: sixRecords(), stampedRecordIds: new Set(['r01']) }),
    );

    expect(plan.totals).toMatchObject({ alreadyStamped: 1, stampsToCreate: 5 });
    expect(plan.owners[0].recordIds).not.toContain('r01');
  });

  it('skips records from before the membership and owners without a membership', () => {
    const plan = planGroomingBackfill(
      input({
        records: [
          record('old', 'u1', '2025-06-01T00:00:00Z'),
          record('nomember', 'u2', '2026-03-01T00:00:00Z'),
        ],
      }),
    );

    expect(plan.totals).toMatchObject({
      beforeMembership: 1,
      ownerWithoutMembership: 1,
      stampsToCreate: 0,
      ownersAffected: 0,
    });
  });

  it('plans each owner separately across pets', () => {
    const plan = planGroomingBackfill(
      input({
        records: [
          ...sixRecords('u1'),
          ...sixRecords('u2')
            .slice(0, 3)
            .map((r) => ({ ...r, id: `x${r.id}` })),
        ],
        memberSince: new Map([
          ['u1', MEMBER_SINCE],
          ['u2', MEMBER_SINCE],
        ]),
      }),
    );

    expect(plan.totals).toMatchObject({ ownersAffected: 2, rewardsToIssue: 1 });
  });

  it('plans one reward per membership year', () => {
    const second = ['01', '02', '03', '04', '05', '06'].map((m) =>
      record(`s${m}`, 'u1', `2027-${m}-10T00:00:00Z`),
    );
    const plan = planGroomingBackfill(
      input({ records: [...sixRecords(), ...second] }),
    );

    expect(plan.owners[0].rewardCycles).toEqual([1, 2]);
    expect(plan.totals.rewardsToIssue).toBe(2);
  });

  it('does not mix stamps of different years into one reward', () => {
    const mixed = [
      ...sixRecords().slice(0, 3),
      ...sixRecords()
        .slice(3)
        .map((r) => ({
          ...r,
          id: `y${r.id}`,
          administeredAt: new Date(`2027-0${r.id.slice(2)}-10T00:00:00Z`),
        })),
    ];
    const plan = planGroomingBackfill(input({ records: mixed }));

    expect(plan.totals.rewardsToIssue).toBe(0);
  });
});
