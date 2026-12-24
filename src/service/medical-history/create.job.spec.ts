import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MedicalRecordType } from '@prisma/client';
import { JCreateMedicalHistoryJob } from './jobs/create.job';

jest.mock('../../common/loyalty/points-ledger', () => ({
  applyPointsChange: jest.fn().mockResolvedValue(undefined),
}));
import { applyPointsChange } from '../../common/loyalty/points-ledger';

jest.mock('../../common/loyalty/grooming-stamp', () => ({
  syncGroomingStamp: jest.fn().mockResolvedValue(undefined),
}));

const body = (overrides: Record<string, unknown> = {}) =>
  ({
    petId: 'pet-1',
    type: MedicalRecordType.RAWAT_JALAN,
    title: 'Kontrol',
    administered_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }) as never;

const buildPrisma = (options: { pet?: unknown; membership?: unknown } = {}) => {
  const create = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'mh-1',
    ...data,
  }));
  const tx = {
    medical_history: { create, count: jest.fn().mockResolvedValue(0) },
    membership: {
      findUnique: jest.fn().mockResolvedValue(options.membership ?? null),
    },
  };
  const prisma = {
    pet: {
      findFirst: jest
        .fn()
        .mockResolvedValue('pet' in options ? options.pet : { userId: 'user-1', species: 'Anjing' }),
    },
    $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
  };

  return { prisma: prisma as never, create };
};

describe('JCreateMedicalHistoryJob', () => {
  beforeEach(() => {
    jest.mocked(applyPointsChange).mockClear();
  });

  it('creates the record inside a transaction', async () => {
    const { prisma, create } = buildPrisma();

    const result = await JCreateMedicalHistoryJob(prisma, body());

    expect(create).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ id: 'mh-1', petId: 'pet-1', title: 'Kontrol' });
  });

  it('rejects an unknown pet', async () => {
    const { prisma, create } = buildPrisma({ pet: null });

    await expect(JCreateMedicalHistoryJob(prisma, body())).rejects.toThrow(NotFoundException);
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a vaccine that is not allowed for the pet species', async () => {
    const { prisma, create } = buildPrisma();

    await expect(
      JCreateMedicalHistoryJob(
        prisma,
        body({ type: MedicalRecordType.VACCINE, vaccine_name: 'F3 (Tricat)' }),
      ),
    ).rejects.toThrow(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('awards points to the owner membership together with the record', async () => {
    const { prisma } = buildPrisma({ membership: { id: 'membership-1' } });

    await JCreateMedicalHistoryJob(prisma, body({ award_points: 50 }));

    expect(applyPointsChange).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ membershipId: 'membership-1', amount: 50, referenceId: 'mh-1' }),
    );
  });

  it('rejects awarding points when the owner has no membership', async () => {
    const { prisma } = buildPrisma({ membership: null });

    await expect(JCreateMedicalHistoryJob(prisma, body({ award_points: 50 }))).rejects.toThrow(
      'Pet owner has no membership',
    );
    expect(applyPointsChange).not.toHaveBeenCalled();
  });
});
