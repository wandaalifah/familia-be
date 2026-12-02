import { NotificationCategory, PointTransactionType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { applyPointsChange } from '../../../common/loyalty/points-ledger';
import { BirthdayCelebration, findBirthdayCelebrations } from '../pet-birthday-rules';

export interface RunPetBirthdaysResult {
  celebrated: number;
  gifted: number;
  // Already celebrated by an earlier run
  skipped: number;
  failed: number;
}

const isDuplicate = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

const buildMessage = ({ pet, age }: BirthdayCelebration): { title: string; message: string } => {
  const greeting = `Hari ini ${pet.name} berulang tahun ke-${age}.`;
  return {
    title: `Selamat ulang tahun ${pet.name}!`,
    message: pet.giftPoints
      ? `${greeting} Sebagai hadiah, ${pet.giftPoints} poin sudah ditambahkan ke akun Anda.`
      : `${greeting} Selamat ulang tahun dari kami!`,
  };
};

// The notification and the gift are saved together. The notification's unique key
// (pet, category, birthday) is what stops a second run from paying the gift again.
const celebrate = async (
  prisma: PrismaService,
  celebration: BirthdayCelebration,
): Promise<{ gifted: boolean }> => {
  const { pet, birthdayDate, year } = celebration;

  return prisma.$transaction(async (tx) => {
    await tx.notification_history.create({
      data: {
        petId: pet.id,
        userId: pet.userId,
        category: NotificationCategory.PET_BIRTHDAY,
        target_due_date: birthdayDate,
        ...buildMessage(celebration),
      },
    });

    if (!pet.giftPoints || !pet.membershipId) return { gifted: false };

    await applyPointsChange(tx, {
      membershipId: pet.membershipId,
      amount: pet.giftPoints,
      type: PointTransactionType.ADJUSTMENT,
      description: `Pet birthday gift: ${pet.name} (${year})`,
      referenceId: `pet-birthday:${pet.id}:${year}`,
      // A gift must not push the member up a tier
      countForTier: false,
    });
    return { gifted: true };
  });
};

export const JRunPetBirthdaysJob = async (
  prisma: PrismaService,
  now: Date = new Date(),
): Promise<RunPetBirthdaysResult> => {
  try {
    // Every pet with a birth date is read and matched in code: simple and fine for a clinic's size
    const pets = await prisma.pet.findMany({
      where: { deleted_at: null, birth_date: { not: null }, users: { deleted_at: null } },
      select: {
        id: true,
        name: true,
        userId: true,
        birth_date: true,
        users: {
          select: {
            membership: {
              select: { id: true, tiers: { select: { pet_birthday_gift_points: true } } },
            },
          },
        },
      },
    });

    const celebrations = findBirthdayCelebrations(
      pets.map((pet) => ({
        id: pet.id,
        name: pet.name,
        userId: pet.userId,
        birthDate: pet.birth_date as Date,
        membershipId: pet.users.membership?.id ?? null,
        giftPoints: pet.users.membership?.tiers?.pet_birthday_gift_points ?? null,
      })),
      now,
    );

    const result: RunPetBirthdaysResult = { celebrated: 0, gifted: 0, skipped: 0, failed: 0 };
    for (const celebration of celebrations) {
      try {
        const { gifted } = await celebrate(prisma, celebration);
        result.celebrated += 1;
        if (gifted) result.gifted += 1;
      } catch (error) {
        if (isDuplicate(error)) {
          result.skipped += 1;
          continue;
        }
        // One pet's failure must not stop the others; the next run retries it
        result.failed += 1;
        console.error(`Pet birthday failed for pet ${celebration.pet.id}:`, error);
      }
    }

    return result;
  } catch (error) {
    console.error('Error in JRunPetBirthdaysJob:', error);
    throw error;
  }
};
