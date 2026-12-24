import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CCreateManualStampDto, CVoidStampDto } from './dto/stamp.dto';
import { JGetStampProgressJob } from './jobs/progress.job';
import { JCreateManualStampJob } from './jobs/create-manual.job';
import { JVoidStampJob } from './jobs/void.job';

@Injectable()
export class GroomingStampService {
  constructor(private readonly prisma: PrismaService) {}

  getMyProgress = (userId: string) => JGetStampProgressJob(this.prisma, userId);

  getOwnerProgress = (userId: string) =>
    JGetStampProgressJob(this.prisma, userId, {
      forAdmin: true,
      requireMembership: true,
    });

  createManualStamp = (adminId: string, body: CCreateManualStampDto) =>
    JCreateManualStampJob(this.prisma, adminId, body);

  voidStamp = (adminId: string, stampId: string, body: CVoidStampDto) =>
    JVoidStampJob(this.prisma, adminId, stampId, body);
}
