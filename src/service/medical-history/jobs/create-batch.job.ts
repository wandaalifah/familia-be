import { HttpException, NotFoundException } from '@nestjs/common';
import { MedicalRecordType } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import {
  CCreateMedicalHistoryBatchDto,
  CreateMedicalHistoryBatchResponse,
} from '../dto/create-batch.dto';
import { assertVaccineAllowed } from '../vaccine-rules';
import { createMedicalHistoryInTx } from './create.job';

// Up to MAX_BATCH_RECORDS creates (dose count, insert, optional points) run in one transaction
const BATCH_TRANSACTION_TIMEOUT_MS = 20_000;

// Rethrows an HTTP error with the record index so the client can mark the right form
const withRecordIndex = (index: number, error: unknown): unknown => {
  if (!(error instanceof HttpException)) return error;
  const ErrorClass = error.constructor as new (message: string) => HttpException;
  return new ErrorClass(`records.${index}: ${error.message}`);
};

export const JCreateMedicalHistoryBatchJob = async (
  prisma: PrismaService,
  body: CCreateMedicalHistoryBatchDto,
): Promise<CreateMedicalHistoryBatchResponse> => {
  try {
    const petIds = [...new Set(body.records.map((record) => record.petId))];
    const pets = await prisma.pet.findMany({
      where: { id: { in: petIds }, deleted_at: null },
      select: { id: true, userId: true, species: true },
    });
    const petById = new Map(pets.map((pet) => [pet.id, pet]));

    // Validate every record before writing anything
    body.records.forEach((record, index) => {
      const pet = petById.get(record.petId);
      if (!pet) {
        throw new NotFoundException(`records.${index}: Pet not found`);
      }
      if (record.type === MedicalRecordType.VACCINE && record.vaccine_name) {
        try {
          assertVaccineAllowed(record.vaccine_name, pet.species);
        } catch (error) {
          throw withRecordIndex(index, error);
        }
      }
    });

    return await prisma.$transaction(
      async (tx) => {
        const created: CreateMedicalHistoryBatchResponse = [];
        // Sequential on purpose: dose numbers count the earlier records of the same pet
        for (const [index, record] of body.records.entries()) {
          try {
            const pet = petById.get(record.petId)!;
            created.push(await createMedicalHistoryInTx(tx, record, pet));
          } catch (error) {
            throw withRecordIndex(index, error);
          }
        }
        return created;
      },
      { timeout: BATCH_TRANSACTION_TIMEOUT_MS },
    );
  } catch (error) {
    console.error('Error in JCreateMedicalHistoryBatchJob:', error);
    throw error;
  }
};
