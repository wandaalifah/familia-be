import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NotificationService } from '../notification/notification.service';
import { PointsService } from '../points/points.service';
import { JResetSeasonalJob } from '../points/jobs/reset-seasonal.job';
import { CronController } from './cron.controller';
import { CronSecretGuard } from './cron-secret.guard';
import { getEndedSeasonYear } from './ended-season';

const SECRET = 'test-cron-secret-0123456789';

describe('cron endpoints', () => {
  let app: INestApplication;
  const runReminders = jest.fn().mockResolvedValue({ planned: 2, created: 1 });
  const runPetBirthdays = jest
    .fn()
    .mockResolvedValue({ celebrated: 1, gifted: 1, skipped: 0, failed: 0 });
  const resetSeasonal = jest
    .fn()
    .mockResolvedValue({ season_year: 2026, reset_count: 3, demoted_count: 1 });
  const originalSecret = process.env.CRON_SECRET;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CronController],
      providers: [
        CronSecretGuard,
        { provide: NotificationService, useValue: { runReminders, runPetBirthdays } },
        { provide: PointsService, useValue: { resetSeasonal } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    process.env.CRON_SECRET = SECRET;
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  afterAll(async () => {
    process.env.CRON_SECRET = originalSecret;
    await app.close();
  });

  const call = (path: string, authorization?: string) => {
    const pending = request(app.getHttpServer()).get(path);
    return authorization ? pending.set('Authorization', authorization) : pending;
  };

  it.each([
    ['no header', undefined],
    ['a wrong secret', 'Bearer wrong-cron-secret-0123456789'],
    ['the secret without Bearer', SECRET],
  ])('rejects %s', async (_case, authorization) => {
    await call('/cron/daily-reminders', authorization).expect(401);
    await call('/cron/seasonal-reset', authorization).expect(401);
    expect(runReminders).not.toHaveBeenCalled();
    expect(resetSeasonal).not.toHaveBeenCalled();
  });

  it.each([
    ['unset', undefined],
    ['too short', 'short'],
  ])('stays closed when CRON_SECRET is %s', async (_case, value) => {
    if (value === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = value;

    await call('/cron/daily-reminders', `Bearer ${value}`).expect(401);
    expect(runReminders).not.toHaveBeenCalled();
  });

  it('runs the daily reminders with the right secret', async () => {
    const response = await call('/cron/daily-reminders', `Bearer ${SECRET}`).expect(200);

    expect(response.body.data).toEqual({ planned: 2, created: 1 });
    expect(runReminders).toHaveBeenCalledTimes(1);
  });

  it('resets the season that just ended', async () => {
    // 1 January 2027, 00:30 in Jakarta
    jest.useFakeTimers({ now: new Date('2026-12-31T17:30:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'] });

    await call('/cron/seasonal-reset', `Bearer ${SECRET}`).expect(200);

    expect(resetSeasonal).toHaveBeenCalledWith(2026);
  });

  it('runs the pet birthday job with the right secret', async () => {
    const response = await call('/cron/pet-birthdays', `Bearer ${SECRET}`).expect(200);

    expect(response.body.data).toEqual({ celebrated: 1, gifted: 1, skipped: 0, failed: 0 });
    expect(runPetBirthdays).toHaveBeenCalledTimes(1);
    await call('/cron/pet-birthdays').expect(401);
  });

  it('does nothing when called outside the year-end window', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T03:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'] });

    const response = await call('/cron/seasonal-reset', `Bearer ${SECRET}`).expect(200);

    expect(response.body.data).toEqual({ skipped: true });
    expect(resetSeasonal).not.toHaveBeenCalled();
  });
});

describe('getEndedSeasonYear (Asia/Jakarta)', () => {
  it.each([
    ['2026-12-31T16:59:59Z', null], // 31 Dec 23:59:59
    ['2026-12-31T17:00:00Z', 2026], // 1 Jan 00:00
    ['2027-01-01T17:30:00Z', 2026], // backup run on 2 Jan
    ['2027-01-07T16:59:59Z', 2026], // last moment of the window
    ['2027-01-07T17:00:00Z', null], // 8 Jan
    ['2027-06-15T00:00:00Z', null],
  ])('%s gives %s', (now, expected) => {
    expect(getEndedSeasonYear(new Date(now))).toBe(expected);
  });
});

describe('seasonal reset cut-off', () => {
  it('leaves out members who joined after the season ended', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      tiers: { findMany: jest.fn().mockResolvedValue([]) },
      membership: { findMany },
    };

    await JResetSeasonalJob(prisma as never, 2026);

    expect(findMany.mock.calls[0][0].where.created_at).toEqual({
      lt: new Date('2026-12-31T17:00:00Z'),
    });
  });
});

describe('vercel.json', () => {
  const { crons } = JSON.parse(readFileSync(join(__dirname, '../../../vercel.json'), 'utf8'));

  it('schedules only routes that exist', () => {
    const paths = new Set(crons.map((cron: { path: string }) => cron.path));

    expect(paths).toEqual(
      new Set(['/cron/daily-reminders', '/cron/pet-birthdays', '/cron/seasonal-reset']),
    );
  });

  // Hobby rejects the deployment if an expression runs more than once a day
  it('has no schedule that runs more than once a day', () => {
    for (const { schedule } of crons as { schedule: string }[]) {
      const [minute, hour] = schedule.split(' ');
      expect(`${minute} ${hour}`).toMatch(/^\d+ \d+$/);
    }
  });
});
