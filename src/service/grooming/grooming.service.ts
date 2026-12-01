import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CGetGroomingReportListDto } from './dto/report.dto';
import { JGetGroomingReportDetailJob } from './jobs/report-detail.job';
import { JGetGroomingReportListJob } from './jobs/report-list.job';

@Injectable()
export class GroomingService {
  constructor(private readonly prisma: PrismaService) {}

  getReportList = (userId: string, query: CGetGroomingReportListDto) =>
    JGetGroomingReportListJob(this.prisma, userId, query);

  getReportDetail = (userId: string, id: string) =>
    JGetGroomingReportDetailJob(this.prisma, userId, id);
}
