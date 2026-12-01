import { PrismaService } from '../../../common/prisma/prisma.service';
import { IGlobalPaginationDto } from '../../../common/dto/pagination.dto';
import { buildPagination } from '../../../common/helpers/pagination';
import {
  CGetGroomingReportListDto,
  GROOMING_REPORT_SELECT,
  GroomingReport,
  ownedGroomingReportWhere,
  toGroomingReport,
} from '../dto/report.dto';

export const JGetGroomingReportListJob = async (
  prisma: PrismaService,
  userId: string,
  query: CGetGroomingReportListDto,
): Promise<{ data: GroomingReport[]; pagination: IGlobalPaginationDto }> => {
  try {
    const { page, limit, petId } = query;
    const where = { ...ownedGroomingReportWhere(userId), ...(petId ? { petId } : {}) };

    const [rows, total] = await Promise.all([
      prisma.medical_history.findMany({
        where,
        orderBy: { administered_at: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: GROOMING_REPORT_SELECT,
      }),
      prisma.medical_history.count({ where }),
    ]);

    return { data: rows.map(toGroomingReport), pagination: buildPagination(page, limit, total) };
  } catch (error) {
    console.error('Error in JGetGroomingReportListJob:', error);
    throw error;
  }
};
