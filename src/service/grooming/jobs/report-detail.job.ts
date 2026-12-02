import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import {
  GROOMING_REPORT_SELECT,
  GroomingReport,
  ownedGroomingReportWhere,
  toGroomingReport,
} from '../dto/report.dto';

export const JGetGroomingReportDetailJob = async (
  prisma: PrismaService,
  userId: string,
  id: string,
): Promise<GroomingReport> => {
  try {
    // Ownership is part of the query, so another customer's id looks the same as a missing one
    const row = await prisma.medical_history.findFirst({
      where: { id, ...ownedGroomingReportWhere(userId) },
      select: GROOMING_REPORT_SELECT,
    });

    if (!row) {
      throw new NotFoundException('Grooming report not found');
    }

    return toGroomingReport(row);
  } catch (error) {
    console.error('Error in JGetGroomingReportDetailJob:', error);
    throw error;
  }
};
