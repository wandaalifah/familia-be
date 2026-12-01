import { Module } from '@nestjs/common';
import { GroomingOptionsController, UserGroomingReportController } from './grooming.controller';
import { GroomingService } from './grooming.service';

@Module({
  controllers: [GroomingOptionsController, UserGroomingReportController],
  providers: [GroomingService],
})
export class GroomingModule {}
