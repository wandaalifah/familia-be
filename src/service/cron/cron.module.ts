import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { PointsModule } from '../points/points.module';
import { CronController } from './cron.controller';
import { CronSecretGuard } from './cron-secret.guard';

@Module({
  imports: [NotificationModule, PointsModule],
  controllers: [CronController],
  providers: [CronSecretGuard],
})
export class CronModule {}
