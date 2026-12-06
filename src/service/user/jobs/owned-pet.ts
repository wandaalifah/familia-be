import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';

// A pet of another customer is reported as missing, so its existence is never revealed.
export const assertOwnedPet = async (
  prisma: PrismaService,
  userId: string,
  petId: string,
): Promise<void> => {
  const pet = await prisma.pet.findFirst({
    where: { id: petId, userId, deleted_at: null },
    select: { id: true },
  });

  if (!pet) {
    throw new NotFoundException('Pet not found');
  }
};
