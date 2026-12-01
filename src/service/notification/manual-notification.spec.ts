import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createMedicalHistorySchema } from '../medical-history/dto/create.dto';
import { createNotificationSchema } from './dto/create.dto';
import { JCancelBroadcastJob } from './jobs/cancel-broadcast.job';
import { JCreateNotificationJob } from './jobs/create.job';
import { JGetNotificationListJob, JGetUserNotificationListJob } from './jobs/list.job';
import {
  JGetUnreadCountJob,
  JMarkAllNotificationsReadJob,
  JMarkNotificationReadJob,
} from './jobs/read.job';

const NOW = new Date('2026-12-01T03:00:00.000Z');
const LATER = '2026-12-05T02:30:00.000Z';

const base = { title: 'Libur klinik', message: 'Klinik tutup', scheduled_at: LATER };
const selected = { ...base, recipient_mode: 'SELECTED' as const, userIds: ['u1', 'u2'] };

// Customers only ever see rows that are due
const VISIBLE = { OR: [{ scheduled_at: null }, { scheduled_at: { lte: NOW } }] };

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('createNotificationSchema', () => {
  const isValid = (body: unknown) => createNotificationSchema.safeParse(body).success;

  it('accepts selected customers or everyone', () => {
    expect(isValid(selected)).toBe(true);
    expect(isValid({ ...base, recipient_mode: 'ALL' })).toBe(true);
  });

  it('never guesses the audience', () => {
    expect(isValid(base)).toBe(false);
    expect(isValid({ ...base, recipient_mode: 'SELECTED' })).toBe(false);
    expect(isValid({ ...selected, userIds: [] })).toBe(false);
    expect(isValid({ ...selected, userIds: ['u1', 'u1'] })).toBe(false);
    expect(isValid({ ...selected, recipient_mode: 'ALL' })).toBe(false);
  });

  it('requires a title, a message and a date with time', () => {
    expect(isValid({ ...selected, title: '  ' })).toBe(false);
    expect(isValid({ ...selected, message: '' })).toBe(false);
    expect(isValid({ ...selected, scheduled_at: '2026-12-05' })).toBe(false);
    expect(isValid({ ...selected, scheduled_at: undefined })).toBe(false);
  });
});

describe('JCreateNotificationJob', () => {
  const buildPrisma = (customerIds: string[]) => {
    const findMany = jest.fn().mockResolvedValue(customerIds.map((id) => ({ id })));
    const createMany = jest.fn().mockResolvedValue({ count: customerIds.length });
    return {
      prisma: { users: { findMany }, notification_history: { createMany } } as never,
      findMany,
      createMany,
    };
  };

  it('stores one scheduled row per recipient under one broadcast id', async () => {
    const { prisma, findMany, createMany } = buildPrisma(['u1', 'u2']);

    const result = await JCreateNotificationJob(prisma, selected);

    expect(findMany.mock.calls[0][0].where).toEqual({
      role: 'CUSTOMER',
      deleted_at: null,
      id: { in: ['u1', 'u2'] },
    });
    const rows = createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      userId: 'u1',
      category: 'MANUAL',
      title: base.title,
      message: base.message,
      broadcast_id: result.broadcast_id,
      scheduled_at: new Date(LATER),
      created_at: new Date(LATER),
      // Start of 5 December in Asia/Jakarta
      target_due_date: new Date('2026-12-04T17:00:00.000Z'),
    });
    expect(rows[1].broadcast_id).toBe(result.broadcast_id);
    expect(result).toMatchObject({ recipients: 2, scheduled_at: new Date(LATER) });
  });

  it('targets every active customer for ALL', async () => {
    const { prisma, findMany } = buildPrisma(['u1']);

    await JCreateNotificationJob(prisma, { ...base, recipient_mode: 'ALL' });

    expect(findMany.mock.calls[0][0].where).toEqual({ role: 'CUSTOMER', deleted_at: null });
  });

  it('creates nothing when a selected id is not an active customer', async () => {
    const { prisma, createMany } = buildPrisma(['u1']);

    await expect(JCreateNotificationJob(prisma, selected)).rejects.toThrow('u2');
    expect(createMany).not.toHaveBeenCalled();
  });

  it('rejects ALL when there is nobody to send to', async () => {
    const { prisma } = buildPrisma([]);

    await expect(
      JCreateNotificationJob(prisma, { ...base, recipient_mode: 'ALL' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a past schedule but tolerates "send now"', async () => {
    const { prisma, createMany } = buildPrisma(['u1', 'u2']);

    await expect(
      JCreateNotificationJob(prisma, { ...selected, scheduled_at: '2026-12-01T02:00:00.000Z' }),
    ).rejects.toThrow('scheduled_at must not be in the past');
    expect(createMany).not.toHaveBeenCalled();

    await JCreateNotificationJob(prisma, { ...selected, scheduled_at: '2026-12-01T02:59:00.000Z' });
    expect(createMany).toHaveBeenCalledTimes(1);
  });
});

describe('scheduled notifications stay hidden from customers until due', () => {
  it('in the list and its total', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);

    await JGetUserNotificationListJob(
      { notification_history: { findMany, count } } as never,
      'u1',
      { page: 1, limit: 10 },
    );

    const where = { userId: 'u1', ...VISIBLE };
    expect(findMany.mock.calls[0][0].where).toEqual(where);
    expect(count.mock.calls[0][0].where).toEqual(where);
  });

  it('in the unread count', async () => {
    const count = jest.fn().mockResolvedValue(0);

    await JGetUnreadCountJob({ notification_history: { count } } as never, 'u1');

    expect(count.mock.calls[0][0].where).toEqual({ userId: 'u1', is_read: false, ...VISIBLE });
  });

  it('when marking one or all as read', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { notification_history: { updateMany } } as never;

    await JMarkNotificationReadJob(prisma, 'u1', 'n1');
    await JMarkAllNotificationsReadJob(prisma, 'u1');

    expect(updateMany.mock.calls[0][0].where).toEqual({ id: 'n1', userId: 'u1', ...VISIBLE });
    expect(updateMany.mock.calls[1][0].where).toEqual({
      userId: 'u1',
      is_read: false,
      ...VISIBLE,
    });
  });
});

describe('admin notification list', () => {
  const runList = async (status?: 'SCHEDULED' | 'SENT') => {
    const findMany = jest.fn().mockResolvedValue([]);
    await JGetNotificationListJob(
      { notification_history: { findMany, count: jest.fn().mockResolvedValue(0) } } as never,
      { page: 1, limit: 10, sort_by: 'created_at', sort_order: 'desc', status },
    );
    return findMany.mock.calls[0][0].where;
  };

  it('shows everything by default and can split scheduled from sent', async () => {
    expect(await runList()).toEqual({});
    expect(await runList('SCHEDULED')).toEqual({ scheduled_at: { gt: NOW } });
    expect(await runList('SENT')).toEqual(VISIBLE);
  });
});

describe('JCancelBroadcastJob', () => {
  const buildPrisma = (deleted: number, existing: number) => {
    const deleteMany = jest.fn().mockResolvedValue({ count: deleted });
    const count = jest.fn().mockResolvedValue(existing);
    return { prisma: { notification_history: { deleteMany, count } } as never, deleteMany };
  };

  it('deletes only rows that are not due yet', async () => {
    const { prisma, deleteMany } = buildPrisma(2, 0);

    await expect(JCancelBroadcastJob(prisma, 'b1')).resolves.toEqual({
      broadcast_id: 'b1',
      cancelled: 2,
    });
    expect(deleteMany.mock.calls[0][0].where).toEqual({
      broadcast_id: 'b1',
      scheduled_at: { gt: NOW },
    });
  });

  it('refuses to cancel what was already sent', async () => {
    await expect(JCancelBroadcastJob(buildPrisma(0, 3).prisma, 'b1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('answers 404 for an unknown broadcast', async () => {
    await expect(JCancelBroadcastJob(buildPrisma(0, 0).prisma, 'nope')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('discharge_notes', () => {
  const record = {
    petId: 'pet-1',
    title: 'Rawat inap',
    administered_at: '2026-12-01T03:00:00.000Z',
    discharge_notes: 'Jaga luka tetap kering',
  };

  it('is kept for RAWAT_INAP and rejected for other types', () => {
    const inpatient = createMedicalHistorySchema.safeParse({ ...record, type: 'RAWAT_INAP' });

    expect(inpatient.data?.discharge_notes).toBe('Jaga luka tetap kering');
    expect(createMedicalHistorySchema.safeParse({ ...record, type: 'GROOMING' }).success).toBe(
      false,
    );
  });
});
