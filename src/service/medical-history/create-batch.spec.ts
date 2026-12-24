import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MedicalRecordType } from '@prisma/client';
import {
  MAX_BATCH_RECORDS,
  createMedicalHistoryBatchSchema,
} from './dto/create-batch.dto';
import { JCreateMedicalHistoryBatchJob } from './jobs/create-batch.job';

jest.mock('../../common/loyalty/grooming-stamp', () => ({
  syncGroomingStamp: jest.fn().mockResolvedValue(undefined),
}));

const record = (overrides: Record<string, unknown> = {}) => ({
  petId: 'pet-1',
  type: MedicalRecordType.RAWAT_JALAN,
  title: 'Kontrol',
  administered_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('createMedicalHistoryBatchSchema', () => {
  it('accepts records for different pets and types', () => {
    const result = createMedicalHistoryBatchSchema.safeParse({
      records: [
        record(),
        record({ petId: 'pet-2', type: MedicalRecordType.VACCINE, vaccine_name: 'Rabies' }),
      ],
    });

    expect(result.success).toBe(true);
  });

  it('rejects an empty records list', () => {
    const result = createMedicalHistoryBatchSchema.safeParse({ records: [] });

    expect(result.success).toBe(false);
  });

  it('rejects more than the maximum number of records', () => {
    const records = Array.from({ length: MAX_BATCH_RECORDS + 1 }, () => record());

    const result = createMedicalHistoryBatchSchema.safeParse({ records });

    expect(result.success).toBe(false);
  });

  it('reports the index of the invalid record in the error path', () => {
    const result = createMedicalHistoryBatchSchema.safeParse({
      records: [record(), record({ type: MedicalRecordType.VACCINE })],
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(['records', 1, 'vaccine_name']);
  });
});

interface PetRow {
  id: string;
  userId: string;
  species: string | null;
}

const PET_DOG: PetRow = { id: 'pet-1', userId: 'user-1', species: 'Anjing' };
const PET_CAT: PetRow = { id: 'pet-2', userId: 'user-2', species: 'Kucing' };

// One shared "tx" client: every create must go through it so a failure rolls all of them back
const buildPrisma = (pets: PetRow[], failOnCreateNumber?: number) => {
  const created: Array<Record<string, any>> = [];
  const create = jest.fn(async ({ data }: { data: Record<string, any> }) => {
    if (failOnCreateNumber === created.length + 1) {
      throw new Error('db failure');
    }
    const row = { id: `mh-${created.length + 1}`, ...data };
    created.push(row);
    return row;
  });
  const count = jest.fn(async ({ where }: { where: Record<string, any> }) =>
    created.filter((row) => row.petId === where.petId && row.type === where.type).length,
  );
  const tx = { medical_history: { create, count } };
  const prisma = {
    pet: { findMany: jest.fn().mockResolvedValue(pets) },
    medical_history: { create: jest.fn() },
    $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
  };

  return { prisma: prisma as never, rawPrisma: prisma, create, created };
};

describe('JCreateMedicalHistoryBatchJob', () => {
  it('creates every record for different pets in a single transaction', async () => {
    const { prisma, rawPrisma, created } = buildPrisma([PET_DOG, PET_CAT]);

    const result = await JCreateMedicalHistoryBatchJob(prisma, {
      records: [
        record({ petId: 'pet-1' }),
        record({ petId: 'pet-2', type: MedicalRecordType.GROOMING, title: 'Mandi' }),
      ],
    } as never);

    expect(rawPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(2);
    expect(created.map((row) => row.petId)).toEqual(['pet-1', 'pet-2']);
  });

  it('never writes outside the transaction client', async () => {
    const { prisma, rawPrisma } = buildPrisma([PET_DOG]);

    await JCreateMedicalHistoryBatchJob(prisma, { records: [record()] } as never);

    expect(rawPrisma.medical_history.create).not.toHaveBeenCalled();
  });

  it('looks up all pets with one query', async () => {
    const { prisma, rawPrisma } = buildPrisma([PET_DOG, PET_CAT]);

    await JCreateMedicalHistoryBatchJob(prisma, {
      records: [record({ petId: 'pet-1' }), record({ petId: 'pet-2' }), record({ petId: 'pet-1' })],
    } as never);

    expect(rawPrisma.pet.findMany).toHaveBeenCalledTimes(1);
  });

  it('propagates the failure of a later record so the whole transaction rolls back', async () => {
    const { prisma } = buildPrisma([PET_DOG], 2);

    await expect(
      JCreateMedicalHistoryBatchJob(prisma, { records: [record(), record()] } as never),
    ).rejects.toThrow('db failure');
  });

  it('names the index of a record whose pet does not exist', async () => {
    const { prisma, create } = buildPrisma([PET_DOG]);

    const attempt = JCreateMedicalHistoryBatchJob(prisma, {
      records: [record(), record({ petId: 'missing-pet' })],
    } as never);

    await expect(attempt).rejects.toThrow(NotFoundException);
    await expect(attempt).rejects.toThrow('records.1');
    expect(create).not.toHaveBeenCalled();
  });

  it('names the index of a vaccine that is not allowed for the pet species', async () => {
    const { prisma, create } = buildPrisma([PET_DOG]);

    const attempt = JCreateMedicalHistoryBatchJob(prisma, {
      records: [
        record(),
        record({ type: MedicalRecordType.VACCINE, vaccine_name: 'F3 (Tricat)' }),
      ],
    } as never);

    await expect(attempt).rejects.toThrow(BadRequestException);
    await expect(attempt).rejects.toThrow('records.1');
    expect(create).not.toHaveBeenCalled();
  });

  it('numbers doses per pet in the order the records are given', async () => {
    const { prisma, created } = buildPrisma([PET_DOG, PET_CAT]);
    const vaccine = (petId: string) =>
      record({ petId, type: MedicalRecordType.VACCINE, vaccine_name: 'Rabies', title: 'Rabies' });

    await JCreateMedicalHistoryBatchJob(prisma, {
      records: [vaccine('pet-1'), vaccine('pet-2'), vaccine('pet-1')],
    } as never);

    expect(created.map((row) => [row.petId, row.dose_number])).toEqual([
      ['pet-1', 1],
      ['pet-2', 1],
      ['pet-1', 2],
    ]);
  });
});
