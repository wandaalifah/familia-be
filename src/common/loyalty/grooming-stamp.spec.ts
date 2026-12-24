import { MedicalRecordType } from '@prisma/client';
import { getStampWindow, isWithinStampWindow, syncGroomingStamp } from './grooming-stamp';

// 10 March 2026, 02:00 in Jakarta (19:00 UTC the day before)
const MEMBER_SINCE = new Date('2026-03-09T19:00:00Z');

describe('stamp window (Asia/Jakarta days)', () => {
  it('runs from the start of the join day to the start of the anniversary day', () => {
    const { start, end } = getStampWindow(MEMBER_SINCE);

    expect(start).toEqual(new Date('2026-03-09T17:00:00Z'));
    expect(end).toEqual(new Date('2027-03-09T17:00:00Z'));
  });

  it('counts a grooming recorded earlier on the join day', () => {
    expect(isWithinStampWindow(new Date('2026-03-09T17:30:00Z'), MEMBER_SINCE)).toBe(true);
  });

  it('counts the last day of the year and rejects the anniversary day', () => {
    expect(isWithinStampWindow(new Date('2027-03-09T16:59:00Z'), MEMBER_SINCE)).toBe(true);
    expect(isWithinStampWindow(new Date('2027-03-09T17:00:00Z'), MEMBER_SINCE)).toBe(false);
  });

  it('rejects a grooming from before the membership', () => {
    expect(isWithinStampWindow(new Date('2026-03-01T00:00:00Z'), MEMBER_SINCE)).toBe(false);
  });
});

const record = (overrides: Record<string, unknown> = {}) => ({
  medicalHistoryId: 'mh-1',
  userId: 'user-1',
  type: MedicalRecordType.GROOMING,
  administeredAt: new Date('2026-06-01T00:00:00Z'),
  ...overrides,
});

const buildTx = (options: { existing?: Record<string, unknown> | null; member?: boolean } = {}) => {
  const tx = {
    grooming_stamp: {
      findUnique: jest.fn().mockResolvedValue(options.existing ?? null),
      upsert: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
    },
    membership: {
      findUnique: jest
        .fn()
        .mockResolvedValue(options.member === false ? null : { created_at: MEMBER_SINCE }),
    },
  };
  return { tx, client: tx as never };
};

describe('syncGroomingStamp', () => {
  it('stamps a grooming record inside the first year', async () => {
    const { tx, client } = buildTx();

    await syncGroomingStamp(client, record());

    expect(tx.grooming_stamp.upsert).toHaveBeenCalledTimes(1);
    expect(tx.grooming_stamp.upsert.mock.calls[0][0].create).toMatchObject({
      userId: 'user-1',
      medical_historyId: 'mh-1',
      earned_at: new Date('2026-06-01T00:00:00Z'),
    });
  });

  it('does not stamp other record types', async () => {
    const { tx, client } = buildTx();

    await syncGroomingStamp(client, record({ type: MedicalRecordType.VACCINE }));

    expect(tx.grooming_stamp.upsert).not.toHaveBeenCalled();
  });

  it('does not stamp a grooming after the first year', async () => {
    const { tx, client } = buildTx();

    await syncGroomingStamp(client, record({ administeredAt: new Date('2027-04-01T00:00:00Z') }));

    expect(tx.grooming_stamp.upsert).not.toHaveBeenCalled();
  });

  it('does not stamp an owner without a membership', async () => {
    const { tx, client } = buildTx({ member: false });

    await syncGroomingStamp(client, record());

    expect(tx.grooming_stamp.upsert).not.toHaveBeenCalled();
  });

  it('voids the stamp when the record stops being grooming', async () => {
    const { tx, client } = buildTx({ existing: { id: 's-1', voided_at: null, voided_by: null } });

    await syncGroomingStamp(client, record({ type: MedicalRecordType.RAWAT_JALAN }));

    expect(tx.grooming_stamp.update.mock.calls[0][0].data.voided_at).toBeInstanceOf(Date);
  });

  it('voids the stamp when the record moves out of the window', async () => {
    const { tx, client } = buildTx({ existing: { id: 's-1', voided_at: null, voided_by: null } });

    await syncGroomingStamp(client, record({ administeredAt: new Date('2027-05-01T00:00:00Z') }));

    expect(tx.grooming_stamp.update).toHaveBeenCalledTimes(1);
  });

  it('leaves an already voided stamp alone when nothing counts', async () => {
    const { tx, client } = buildTx({ existing: { id: 's-1', voided_at: new Date() } });

    await syncGroomingStamp(client, record({ type: MedicalRecordType.RAWAT_JALAN }));

    expect(tx.grooming_stamp.update).not.toHaveBeenCalled();
  });

  it('revives a stamp that was auto-voided and counts again', async () => {
    const { tx, client } = buildTx({
      existing: { id: 's-1', voided_at: new Date(), voided_by: null },
    });

    await syncGroomingStamp(client, record());

    expect(tx.grooming_stamp.upsert.mock.calls[0][0].update).toMatchObject({ voided_at: null });
  });

  it('never revives a stamp an admin voided', async () => {
    const { tx, client } = buildTx({
      existing: { id: 's-1', voided_at: new Date(), voided_by: 'admin-1' },
    });

    await syncGroomingStamp(client, record());

    expect(tx.grooming_stamp.upsert).not.toHaveBeenCalled();
  });
});
