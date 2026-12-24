import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CVoidStampDto, StampItem } from '../dto/stamp.dto';

// Voids a stamp instead of deleting it, so the card keeps an audit trail. A voided stamp is
// never revived automatically. A reward that was already issued is not taken back.
export const JVoidStampJob = async (
  prisma: PrismaService,
  adminId: string,
  stampId: string,
  body: CVoidStampDto,
): Promise<StampItem> => {
  try {
    // The voided_at condition keeps two admins from voiding the same stamp twice
    const { count } = await prisma.grooming_stamp.updateMany({
      where: { id: stampId, voided_at: null },
      data: { voided_at: new Date(), voided_by: adminId, note: body.note },
    });

    if (count === 0) {
      const existing = await prisma.grooming_stamp.findUnique({
        where: { id: stampId },
        select: { id: true },
      });
      if (!existing) {
        throw new NotFoundException('Stamp not found');
      }
      throw new ConflictException('Stamp has already been voided');
    }

    return await prisma.grooming_stamp.findUniqueOrThrow({
      where: { id: stampId },
      select: {
        id: true,
        earned_at: true,
        source: true,
        note: true,
        voided_at: true,
      },
    });
  } catch (error) {
    console.error('Error in JVoidStampJob:', error);
    throw error;
  }
};
