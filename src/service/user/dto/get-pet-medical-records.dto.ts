import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { MedicalRecordType, Prisma } from '@prisma/client';
import { globalPaginationQuerySchema } from '../../../common/dto/pagination.dto';
import { dateQuerySchema } from '../../../common/helpers/date-range';

export const getUserPetMedicalRecordsSchema = globalPaginationQuerySchema.extend({
  type: z.enum(MedicalRecordType).optional(),
  // Range on administered_at; a date-only endDate covers the whole day
  startDate: dateQuerySchema.optional(),
  endDate: dateQuerySchema.optional(),
  sort_order: z.enum(['asc', 'desc']).default('desc'),
});

export class CGetUserPetMedicalRecordsDto extends createZodDto(getUserPetMedicalRecordsSchema) {}

const recordArgs = Prisma.validator<Prisma.medical_historyDefaultArgs>()({
  select: {
    id: true,
    petId: true,
    type: true,
    title: true,
    complaint: true,
    clinical_signs: true,
    diagnosis: true,
    weight: true,
    temperature: true,
    appetite: true,
    defecation: true,
    urination: true,
    vomiting: true,
    treatment: true,
    prescription: true,
    notes: true,
    vaccine_name: true,
    dose_number: true,
    administered_at: true,
    discharged_at: true,
    discharge_notes: true,
    next_due_date: true,
    doctor_name: true,
    medical_staff_name: true,
    // Only used to tell whether a grooming report exists
    grooming_detail: { select: { id: true } },
  },
});

export const USER_PET_RECORD_SELECT = recordArgs.select;

type RecordRow = Prisma.medical_historyGetPayload<typeof recordArgs>;

export type UserPetMedicalRecord = Omit<RecordRow, 'grooming_detail'> & {
  has_grooming_report: boolean;
};
