import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { createMedicalHistorySchema, CreateMedicalHistoryResponse } from './create.dto';

// Keeps the single transaction well inside the database transaction timeout
export const MAX_BATCH_RECORDS = 10;

// Every record is a complete single-create payload, including its own petId,
// so one batch can hold records for different pets.
export const createMedicalHistoryBatchSchema = z.object({
  records: z.array(createMedicalHistorySchema).min(1).max(MAX_BATCH_RECORDS),
});

export class CCreateMedicalHistoryBatchDto extends createZodDto(createMedicalHistoryBatchSchema) {}

export type CreateMedicalHistoryBatchResponse = CreateMedicalHistoryResponse[];
