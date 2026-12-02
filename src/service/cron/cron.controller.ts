import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { IGlobalResponseDto } from '../../common/dto/response.dto';
import { NotificationService } from '../notification/notification.service';
import { PointsService } from '../points/points.service';
import { CronSecretGuard } from './cron-secret.guard';
import { getEndedSeasonYear } from './ended-season';

// Called by Vercel Cron (see vercel.json). On Vercel no instance stays alive for
// in-process @Cron timers. Delivery is best effort and may repeat, so both jobs are idempotent.
@ApiExcludeController()
@UseGuards(CronSecretGuard)
@Controller('/cron')
export class CronController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly pointsService: PointsService,
  ) {}

  @Get('/daily-reminders')
  async runDailyReminders(): Promise<IGlobalResponseDto> {
    const result = await this.notificationService.runReminders();
    console.log(`Cron daily-reminders: ${result.created} created (${result.planned} planned)`);
    return { status: true, message: 'Daily reminders done', data: result };
  }

  @Get('/pet-birthdays')
  async runPetBirthdays(): Promise<IGlobalResponseDto> {
    const result = await this.notificationService.runPetBirthdays();
    console.log(
      `Cron pet-birthdays: ${result.celebrated} celebrated, ${result.gifted} gifted, ${result.skipped} skipped, ${result.failed} failed`,
    );
    return { status: true, message: 'Pet birthdays done', data: result };
  }

  @Get('/seasonal-reset')
  async runSeasonalReset(): Promise<IGlobalResponseDto> {
    const seasonYear = getEndedSeasonYear();
    if (seasonYear === null) {
      return { status: true, message: 'Not in the year-end window', data: { skipped: true } };
    }

    const result = await this.pointsService.resetSeasonal(seasonYear);
    console.log(
      `Cron seasonal-reset ${result.season_year}: ${result.reset_count} reset, ${result.demoted_count} demoted`,
    );
    return { status: true, message: 'Seasonal reset done', data: result };
  }
}
