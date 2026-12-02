import { Injectable } from "@nestjs/common";
import { PrismaService } from "src/common/prisma/prisma.service";
import { ExcelExportService } from "src/common/services/excel-export.service";
import { CExportMedicalHistoryDto, CGetMedicalHistoryListDto, CGetUpcomingDuesDto } from "./dto/list.dto";
import { JExportMedicalHistoryJob } from "./jobs/export.job";
import { JGetUpcomingDuesJob } from "./jobs/upcoming-dues.job";
import { CGetVaccinesDto } from "./dto/vaccines.dto";
import { JGetVaccinesJob } from "./jobs/vaccines.job";
import { CCreateMedicalHistoryDto } from "./dto/create.dto";
import { CUpdateMedicalHistoryDto } from "./dto/update.dto";
import { JGetMedicalHistoryListJob } from "./jobs/list.job";
import { JGetMedicalHistoryDetailJob } from "./jobs/detail.job";
import { JCreateMedicalHistoryJob } from "./jobs/create.job";
import { CCreateMedicalHistoryBatchDto } from "./dto/create-batch.dto";
import { JCreateMedicalHistoryBatchJob } from "./jobs/create-batch.job";
import { JUpdateMedicalHistoryJob } from "./jobs/update.job";
import { JDeleteMedicalHistoryJob } from "./jobs/delete.job";

@Injectable()
export class MedicalHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly excel: ExcelExportService,
  ) {}

  exportMedicalHistory = (
    query: CExportMedicalHistoryDto,
  ) => JExportMedicalHistoryJob(this.prisma, this.excel, query);

  getMedicalHistoryList = (
    query: CGetMedicalHistoryListDto,
  ) => JGetMedicalHistoryListJob(this.prisma, query);

  getVaccines = (
    query: CGetVaccinesDto,
  ) => JGetVaccinesJob(this.prisma, query);

  getUpcomingDues = (
    query: CGetUpcomingDuesDto,
  ) => JGetUpcomingDuesJob(this.prisma, query);

  getMedicalHistoryDetail = (
    id: string,
  ) => JGetMedicalHistoryDetailJob(this.prisma, id);

  createMedicalHistory = (
    body: CCreateMedicalHistoryDto,
  ) => JCreateMedicalHistoryJob(this.prisma, body);

  createMedicalHistoryBatch = (
    body: CCreateMedicalHistoryBatchDto,
  ) => JCreateMedicalHistoryBatchJob(this.prisma, body);

  updateMedicalHistory = (
    id: string,
    body: CUpdateMedicalHistoryDto,
  ) => JUpdateMedicalHistoryJob(this.prisma, id, body);

  deleteMedicalHistory = (
    id: string,
  ) => JDeleteMedicalHistoryJob(this.prisma, id);
}
