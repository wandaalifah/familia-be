import { PrismaService } from '../../../common/prisma/prisma.service';
import { UserPetSummary } from '../dto/get-pets.dto';
import { PET_SUMMARY_SELECT, withPetTotals } from './pet-summary';

export const JGetUserPetsJob = async (
  prisma: PrismaService,
  userId: string,
): Promise<UserPetSummary[]> => {
  try {
    const pets = await prisma.pet.findMany({
      where: { userId, deleted_at: null },
      orderBy: { created_at: 'desc' },
      select: PET_SUMMARY_SELECT,
    });

    return await withPetTotals(prisma, pets);
  } catch (error) {
    console.error('Error in JGetUserPetsJob:', error);
    throw error;
  }
};
