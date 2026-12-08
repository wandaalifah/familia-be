import { buildTierProgress, couponAffordability, withVaccineStatus } from './member-rules';

const tier = (level: number, requiredPoints: number, name = `Tier ${level}`) => ({
  id: `tier-${level}`,
  name,
  level,
  required_points: requiredPoints,
});

describe('buildTierProgress', () => {
  it('measures progress between the current and the next tier threshold', () => {
    const result = buildTierProgress(620, tier(3, 500, 'Gold'), tier(4, 1000, 'Platinum'));

    expect(result.progress_percent).toBe(24);
    expect(result.next_tier).toEqual({ ...tier(4, 1000, 'Platinum'), points_needed: 380 });
  });

  it('counts from zero when the member has no tier yet', () => {
    const result = buildTierProgress(250, null, tier(1, 500));

    expect(result.progress_percent).toBe(50);
    expect(result.next_tier?.points_needed).toBe(250);
  });

  it('reports full progress and no next tier at the highest tier', () => {
    const result = buildTierProgress(5000, tier(5, 3000), null);

    expect(result).toEqual({ next_tier: null, progress_percent: 100 });
  });

  it('never goes below zero or above one hundred percent', () => {
    expect(buildTierProgress(100, tier(3, 500), tier(4, 1000)).progress_percent).toBe(0);
    expect(buildTierProgress(1200, tier(3, 500), tier(4, 1000)).progress_percent).toBe(100);
  });

  it('does not show full progress before the next tier is actually reached', () => {
    const result = buildTierProgress(999, tier(0, 0), tier(1, 1000));

    expect(result.progress_percent).toBe(99);
    expect(result.next_tier?.points_needed).toBe(1);
  });

  it('reports zero points needed once the next threshold is reached', () => {
    const result = buildTierProgress(1000, tier(3, 500), tier(4, 1000));

    expect(result.next_tier?.points_needed).toBe(0);
  });

  it('treats equal thresholds as complete once reached, instead of dividing by zero', () => {
    expect(buildTierProgress(500, tier(3, 500), tier(4, 500)).progress_percent).toBe(100);
  });

  it('treats equal thresholds as not started while they are not reached', () => {
    expect(buildTierProgress(300, tier(3, 500), tier(4, 500)).progress_percent).toBe(0);
  });
});

describe('withVaccineStatus', () => {
  const today = new Date('2026-12-06T05:00:00.000Z');
  const record = (name: string | null, administered: string, due: string | null) => ({
    id: `${name}-${administered}`,
    vaccine_name: name,
    administered_at: new Date(administered),
    next_due_date: due ? new Date(due) : null,
  });

  it('marks only the newest dose of a vaccine as upcoming and the older ones as completed', () => {
    const result = withVaccineStatus(
      [
        record('Rabies', '2026-10-15T03:00:00Z', '2027-10-15T00:00:00Z'),
        record('Rabies', '2026-09-15T03:00:00Z', '2026-10-15T00:00:00Z'),
      ],
      today,
    );

    expect(result.map((item) => item.status)).toEqual(['UPCOMING', 'COMPLETED']);
  });

  it('marks the newest dose as overdue when its due date has passed', () => {
    const result = withVaccineStatus(
      [record('Rabies', '2025-10-15T03:00:00Z', '2026-11-15T00:00:00Z')],
      today,
    );

    expect(result[0].status).toBe('OVERDUE');
  });

  it('treats a vaccine due today as still upcoming', () => {
    const result = withVaccineStatus(
      [record('Rabies', '2026-11-06T03:00:00Z', '2026-12-06T00:00:00Z')],
      today,
    );

    expect(result[0].status).toBe('UPCOMING');
  });

  it('judges each vaccine on its own, ignoring name case and spacing', () => {
    const result = withVaccineStatus(
      [
        record('DHPPi', '2026-11-01T03:00:00Z', '2027-11-01T00:00:00Z'),
        record(' rabies ', '2026-10-15T03:00:00Z', '2027-10-15T00:00:00Z'),
        record('Rabies', '2026-09-15T03:00:00Z', '2026-10-15T00:00:00Z'),
      ],
      today,
    );

    expect(result.map((item) => item.status)).toEqual(['UPCOMING', 'UPCOMING', 'COMPLETED']);
  });

  it('treats a newest dose without a due date as completed', () => {
    const result = withVaccineStatus([record('Rabies', '2026-10-15T03:00:00Z', null)], today);

    expect(result[0].status).toBe('COMPLETED');
  });

  it('does not let vaccine records without a name hide each other', () => {
    const result = withVaccineStatus(
      [
        record(null, '2026-11-01T03:00:00Z', '2027-11-01T00:00:00Z'),
        record('  ', '2026-10-01T03:00:00Z', '2026-11-01T00:00:00Z'),
      ],
      today,
    );

    expect(result.map((item) => item.status)).toEqual(['UPCOMING', 'OVERDUE']);
  });

  it('judges a due date by the Jakarta calendar day, not by the UTC day', () => {
    // 17:00Z on 6 Dec is already 00:00 on 7 Dec in Jakarta, so it is tomorrow for a 05:00Z "now"
    const upcoming = withVaccineStatus(
      [record('Rabies', '2026-11-06T03:00:00Z', '2026-12-06T17:00:00Z')],
      today,
    );
    // 16:59Z on 5 Dec is still 5 Dec in Jakarta: yesterday
    const overdue = withVaccineStatus(
      [record('Rabies', '2026-11-05T03:00:00Z', '2026-12-05T16:59:00Z')],
      today,
    );

    expect(upcoming[0].status).toBe('UPCOMING');
    expect(overdue[0].status).toBe('OVERDUE');
  });

  it('keeps the order and the other fields of every record', () => {
    const input = [
      record('Rabies', '2026-10-15T03:00:00Z', '2027-10-15T00:00:00Z'),
      record('DHPPi', '2026-09-01T03:00:00Z', '2026-10-01T00:00:00Z'),
    ];

    const result = withVaccineStatus(input, today);

    expect(result.map((item) => item.id)).toEqual(input.map((item) => item.id));
    expect(result[1]).toMatchObject({ vaccine_name: 'DHPPi', status: 'OVERDUE' });
  });
});

describe('couponAffordability', () => {
  it('allows a coupon the balance covers', () => {
    expect(couponAffordability(250, 750)).toEqual({ can_redeem: true, points_short: 0 });
  });

  it('allows a coupon that costs exactly the balance', () => {
    expect(couponAffordability(250, 250)).toEqual({ can_redeem: true, points_short: 0 });
  });

  it('reports how many points are missing', () => {
    expect(couponAffordability(500, 120)).toEqual({ can_redeem: false, points_short: 380 });
  });

  it('treats a member without points as unable to redeem anything', () => {
    expect(couponAffordability(1, 0)).toEqual({ can_redeem: false, points_short: 1 });
  });
});
