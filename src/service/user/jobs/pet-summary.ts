import { MedicalRecordType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { UserPetSummary } from '../dto/get-pets.dto';

export const PET_SUMMARY_SELECT = {
  id: true,
  name: true,
  species: true,
  breed: true,
  birth_date: true,
  is_neutered: true,
  avatar: true,
  created_at: true,
  updated_at: true,
} satisfies Prisma.petSelect;

export type PetBase = Prisma.petGetPayload<{ select: typeof PET_SUMMARY_SELECT }>;

/**
 * Adds the totals taken from the records of each pet. The database does the counting
 * (one query per kind of total for all pets at once), so a pet with years of records
 * costs the same as one without.
 */
export const withPetTotals = async (
  prisma: PrismaService,
  pets: readonly PetBase[],
): Promise<UserPetSummary[]> => {
  if (pets.length === 0) return [];

  const petIds = pets.map((pet) => pet.id);
  const [totals, vaccineTotals, weights] = await Promise.all([
    prisma.medical_history.groupBy({
      by: ['petId'],
      where: { petId: { in: petIds } },
      _count: { _all: true },
      _max: { administered_at: true },
    }),
    prisma.medical_history.groupBy({
      by: ['petId'],
      where: { petId: { in: petIds }, type: MedicalRecordType.VACCINE },
      _count: { _all: true },
    }),
    // Newest first, one row per pet: the latest weight that was actually recorded
    prisma.medical_history.findMany({
      where: { petId: { in: petIds }, weight: { not: null } },
      orderBy: { administered_at: 'desc' },
      distinct: ['petId'],
      select: { petId: true, weight: true },
    }),
  ]);

  const totalsByPet = new Map(totals.map((row) => [row.petId, row]));
  const vaccinesByPet = new Map(vaccineTotals.map((row) => [row.petId, row._count._all]));
  const weightByPet = new Map(weights.map((row) => [row.petId, row.weight]));

  return pets.map((pet) => ({
    ...pet,
    last_visit_at: totalsByPet.get(pet.id)?._max.administered_at ?? null,
    latest_weight: weightByPet.get(pet.id) ?? null,
    records_count: totalsByPet.get(pet.id)?._count._all ?? 0,
    vaccines_count: vaccinesByPet.get(pet.id) ?? 0,
  }));
};
