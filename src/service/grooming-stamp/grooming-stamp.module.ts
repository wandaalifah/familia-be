import { Module } from '@nestjs/common';
import { GroomingStampService } from './grooming-stamp.service';
import {
  AdminGroomingStampController,
  UserGroomingStampController,
} from './grooming-stamp.controller';

@Module({
  controllers: [UserGroomingStampController, AdminGroomingStampController],
  providers: [GroomingStampService],
})
export class GroomingStampModule {}
