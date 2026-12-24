import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MedicalRecordType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CUpdateMedicalHistoryDto, UpdateMedicalHistoryResponse } from '../dto/update.dto';
import { syncGroomingStamp } from '../../../common/loyalty/grooming-stamp';
import { daysUntil } from '../../notification/reminder-rules';
import { assertVaccineAllowed, deriveNextDueDate, resolveDoseNumber } from '../vaccine-rules';

type ExistingRecord = Prisma.medical_historyGetPayload<{}>;

// Fields that feed the automatic next_due_date calculation
const SCHEDULE_FIELDS = [
  'type',
  'administered_at',
  'dose_number',
  'vaccine_name',
  'petId',
  'next_due_date',
] as const;
// Types whose next_due_date is always derived, never client-provided
const AUTO_DUE_DATE_TYPES: MedicalRecordType[] = [
  MedicalRecordType.VACCINE,
  MedicalRecordType.DEWORMING,
];
// Fields that decide which vaccine catalog applies
const CATALOG_FIELDS = ['vaccine_name', 'petId', 'type'] as const;

const touches = (
  body: CUpdateMedicalHistoryDto,
  fields: readonly (keyof CUpdateMedicalHistoryDto)[],
): boolean => fields.some((field) => body[field] !== undefined);

// Conditional rules are evaluated against the resulting record, not just the patch.
const assertRecordRules = (
  body: CUpdateMedicalHistoryDto,
  existing: ExistingRecord,
  species: string | null,
): void => {
  const type = body.type ?? existing.type;
  const vaccineName = body.vaccine_name ?? existing.vaccine_name;

  if (type === MedicalRecordType.VACCINE && !vaccineName) {
    throw new BadRequestException('vaccine_name is required when type is VACCINE');
  }
  if (body.grooming && type !== MedicalRecordType.GROOMING) {
    throw new BadRequestException('grooming is only allowed when type is GROOMING');
  }
  if (body.discharged_at && type !== MedicalRecordType.RAWAT_INAP) {
    throw new BadRequestException('discharged_at is only allowed when type is RAWAT_INAP');
  }
  if (body.discharge_notes && type !== MedicalRecordType.RAWAT_INAP) {
    throw new BadRequestException('discharge_notes is only allowed when type is RAWAT_INAP');
  }
  // Evaluated on the resulting record: either date may come from the patch or the stored row
  const dischargedAt =
    body.discharged_at === undefined ? existing.discharged_at : body.discharged_at;
  const administeredAt = body.administered_at ?? existing.administered_at;
  if (
    type === MedicalRecordType.RAWAT_INAP &&
    dischargedAt &&
    new Date(dischargedAt) < new Date(administeredAt)
  ) {
    throw new BadRequestException('discharged_at must not be earlier than administered_at');
  }
  // Only when either date is being changed, so unrelated edits of older records still work
  const nextDueDate = body.next_due_date ?? existing.next_due_date;
  if (
    type === MedicalRecordType.RAWAT_INAP &&
    touches(body, ['discharged_at', 'next_due_date']) &&
    dischargedAt &&
    nextDueDate &&
    daysUntil(new Date(nextDueDate), new Date(dischargedAt)) < 0
  ) {
    throw new BadRequestException('next_due_date must not be earlier than discharged_at');
  }
  // Legacy records may hold a vaccine name outside the catalog; only re-validate
  // when the vaccine, the pet (species) or the type is actually being changed.
  if (type === MedicalRecordType.VACCINE && vaccineName && touches(body, CATALOG_FIELDS)) {
    assertVaccineAllowed(vaccineName, species);
  }
};

// Recomputes the dose and the automatic next_due_date from the resulting record.
const resolveSchedule = async (
  prisma: PrismaService,
  id: string,
  body: CUpdateMedicalHistoryDto,
  existing: ExistingRecord,
): Promise<{ doseNumber: number | null; nextDueDate: Date | null | undefined }> => {
  const type = body.type ?? existing.type;
  const vaccineName = body.vaccine_name ?? existing.vaccine_name;

  const doseNumber =
    type === MedicalRecordType.VACCINE && vaccineName
      ? await resolveDoseNumber(prisma, {
          petId: body.petId ?? existing.petId,
          vaccineName,
          excludeId: id,
          requested: body.dose_number ?? existing.dose_number,
        })
      : null;

  if (!touches(body, SCHEDULE_FIELDS)) {
    return { doseNumber, nextDueDate: undefined };
  }

  // A stored auto-derived date must not leak into a type that doesn't derive one
  const inheritedDueDate = AUTO_DUE_DATE_TYPES.includes(existing.type)
    ? null
    : existing.next_due_date;
  const providedDueDate = body.next_due_date ? new Date(body.next_due_date) : inheritedDueDate;
  const nextDueDate = deriveNextDueDate(
    type,
    new Date(body.administered_at ?? existing.administered_at),
    doseNumber,
    providedDueDate,
  );
  return { doseNumber, nextDueDate };
};

// Saves the new report card, or drops a stale one when the record stops being GROOMING
const resolveGroomingWrite = (
  type: MedicalRecordType,
  grooming: CUpdateMedicalHistoryDto['grooming'],
  hasStoredReport: boolean,
): Prisma.grooming_detailUpdateOneWithoutMedical_historyNestedInput | undefined => {
  if (grooming) return { upsert: { create: grooming, update: grooming } };
  if (hasStoredReport && type !== MedicalRecordType.GROOMING) return { delete: true };
  return undefined;
};

export const JUpdateMedicalHistoryJob = async (
  prisma: PrismaService,
  id: string,
  body: CUpdateMedicalHistoryDto,
): Promise<UpdateMedicalHistoryResponse> => {
  try {
    const existing = await prisma.medical_history.findUnique({
      where: { id },
      include: { grooming_detail: { select: { id: true } } },
    });
    if (!existing) {
      throw new NotFoundException('Medical history not found');
    }

    const pet = await prisma.pet.findFirst({
      where: { id: body.petId ?? existing.petId, deleted_at: null },
      select: { species: true, userId: true },
    });
    if (!pet) {
      throw new NotFoundException('Pet not found');
    }

    assertRecordRules(body, existing, pet.species);
    const { doseNumber, nextDueDate } = await resolveSchedule(prisma, id, body, existing);

    const type = body.type ?? existing.type;
    const isVaccine = type === MedicalRecordType.VACCINE;
    const { grooming, ...fields } = body;
    const groomingWrite = resolveGroomingWrite(type, grooming, Boolean(existing.grooming_detail));

    // The stamp follows the record, so both change together
    return await prisma.$transaction(async (tx) => {
      const updated = await tx.medical_history.update({
        where: { id },
        data: {
          ...fields,
          ...(groomingWrite ? { grooming_detail: groomingWrite } : {}),
          vaccine_name: isVaccine ? (body.vaccine_name ?? existing.vaccine_name) : null,
          dose_number: doseNumber,
          ...(nextDueDate === undefined ? {} : { next_due_date: nextDueDate }),
          // Leaving RAWAT_INAP clears any stale discharge data
          ...(type === MedicalRecordType.RAWAT_INAP
            ? {}
            : { discharged_at: null, discharge_notes: null }),
        },
        include: { grooming_detail: true },
      });

      await syncGroomingStamp(tx, {
        medicalHistoryId: id,
        userId: pet.userId,
        type: updated.type,
        administeredAt: updated.administered_at,
      });

      return updated;
    });
  } catch (error) {
    console.error('Error in JUpdateMedicalHistoryJob:', error);
    throw error;
  }
};
