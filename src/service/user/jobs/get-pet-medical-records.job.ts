import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { IGlobalPaginationDto } from '../../../common/dto/pagination.dto';
import { buildPagination } from '../../../common/helpers/pagination';
import { buildDateRange } from '../../../common/helpers/date-range';
import {
  CGetUserPetMedicalRecordsDto,
  USER_PET_RECORD_SELECT,
  UserPetMedicalRecord,
} from '../dto/get-pet-medical-records.dto';
import { assertOwnedPet } from './owned-pet';

export const JGetUserPetMedicalRecordsJob = async (
  prisma: PrismaService,
  userId: string,
  petId: string,
  query: CGetUserPetMedicalRecordsDto,
): Promise<{ data: UserPetMedicalRecord[]; pagination: IGlobalPaginationDto }> => {
  try {
    await assertOwnedPet(prisma, userId, petId);

    const { page, limit, type, startDate, endDate, sort_order } = query;
    const administeredRange = buildDateRange(startDate, endDate);

    const where: Prisma.medical_historyWhereInput = {
      petId,
      ...(type ? { type } : {}),
      ...(administeredRange ? { administered_at: administeredRange } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.medical_history.findMany({
        where,
        // id breaks ties so rows with the same time never repeat or vanish between pages
        orderBy: [{ administered_at: sort_order }, { id: sort_order }],
        skip: (page - 1) * limit,
        take: limit,
        select: USER_PET_RECORD_SELECT,
      }),
      prisma.medical_history.count({ where }),
    ]);

    const data = rows.map(({ grooming_detail, ...record }) => ({
      ...record,
      has_grooming_report: grooming_detail !== null,
    }));

    return { data, pagination: buildPagination(page, limit, total) };
  } catch (error) {
    console.error('Error in JGetUserPetMedicalRecordsJob:', error);
    throw error;
  }
};
