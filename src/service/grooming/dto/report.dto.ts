import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { MedicalRecordType, Prisma } from '@prisma/client';
import { globalPaginationQuerySchema } from '../../../common/dto/pagination.dto';

export const listGroomingReportSchema = globalPaginationQuerySchema.extend({
  petId: z.string().min(1).optional(),
});

export class CGetGroomingReportListDto extends createZodDto(listGroomingReportSchema) {}

// Only what the report card shows: no clinical fields reach the customer
export const GROOMING_REPORT_SELECT = {
  id: true,
  petId: true,
  administered_at: true,
  next_due_date: true,
  notes: true,
  pet: { select: { name: true } },
  grooming_detail: true,
} satisfies Prisma.medical_historySelect;

type GroomingReportRow = Prisma.medical_historyGetPayload<{
  select: typeof GROOMING_REPORT_SELECT;
}>;

export const ownedGroomingReportWhere = (userId: string): Prisma.medical_historyWhereInput => ({
  type: MedicalRecordType.GROOMING,
  grooming_detail: { isNot: null },
  pet: { userId, deleted_at: null },
});

export const toGroomingReport = (row: GroomingReportRow) => {
  // Guaranteed by ownedGroomingReportWhere
  const detail = row.grooming_detail!;
  return {
    id: row.id,
    pet_id: row.petId,
    pet_name: row.pet.name,
    groomer_name: detail.groomer_name,
    date: row.administered_at,
    grade: detail.grade,
    mood: detail.mood,
    conditions: {
      ears: detail.ears,
      coat: detail.coat,
      eyes: detail.eyes,
      nails: detail.nails,
      nails_other: detail.nails_other,
      teeth: detail.teeth,
    },
    treatments: detail.treatments,
    treatment_other: detail.treatment_other,
    recommended_interval_weeks: detail.recommended_interval_weeks,
    next_appointment: row.next_due_date,
    notes: row.notes,
  };
};

export type GroomingReport = ReturnType<typeof toGroomingReport>;
