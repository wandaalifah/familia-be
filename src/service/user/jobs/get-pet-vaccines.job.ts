import { MedicalRecordType } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { VaccineStatus, withVaccineStatus } from '../member-rules';
import { assertOwnedPet } from './owned-pet';

// Newest first and capped, so a very long history cannot make the response grow without limit
const MAX_VACCINE_RECORDS = 200;

export interface UserPetVaccine {
  id: string;
  vaccine_name: string | null;
  dose_number: number | null;
  administered_at: Date;
  next_due_date: Date | null;
  doctor_name: string | null;
  status: VaccineStatus;
}

export const JGetUserPetVaccinesJob = async (
  prisma: PrismaService,
  userId: string,
  petId: string,
  now: Date = new Date(),
): Promise<UserPetVaccine[]> => {
  try {
    await assertOwnedPet(prisma, userId, petId);

    const records = await prisma.medical_history.findMany({
      where: { petId, type: MedicalRecordType.VACCINE },
      // id breaks ties, so the same dose is always the newest one of its vaccine
      orderBy: [{ administered_at: 'desc' }, { id: 'desc' }],
      take: MAX_VACCINE_RECORDS,
      select: {
        id: true,
        vaccine_name: true,
        dose_number: true,
        administered_at: true,
        next_due_date: true,
        doctor_name: true,
      },
    });

    return withVaccineStatus(records, now);
  } catch (error) {
    console.error('Error in JGetUserPetVaccinesJob:', error);
    throw error;
  }
};
