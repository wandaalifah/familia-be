import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { UserPetSummary } from '../dto/get-pets.dto';
import { PET_SUMMARY_SELECT, withPetTotals } from './pet-summary';

export const JGetUserPetDetailJob = async (
  prisma: PrismaService,
  userId: string,
  petId: string,
): Promise<UserPetSummary> => {
  try {
    const pet = await prisma.pet.findFirst({
      where: { id: petId, userId, deleted_at: null },
      select: PET_SUMMARY_SELECT,
    });

    if (!pet) {
      throw new NotFoundException('Pet not found');
    }

    const [summary] = await withPetTotals(prisma, [pet]);
    return summary;
  } catch (error) {
    console.error('Error in JGetUserPetDetailJob:', error);
    throw error;
  }
};
