import { Controller, Get, Param, Query, Request, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guard/jwt-auth.guard';
import { RolesGuard } from '../auth/guard/roles.guard';
import { Roles } from '../auth/guard/roles.decorator';
import type { IGlobalResponseDto } from '../../common/dto/response.dto';
import { GROOMING_OPTIONS } from './dto/grooming-detail.dto';
import { CGetGroomingReportListDto } from './dto/report.dto';
import { GroomingService } from './grooming.service';

// Checklist options, used by the admin form and the customer report card
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.CUSTOMER)
@Controller('/grooming')
export class GroomingOptionsController {
  @Get('/options')
  getOptions(): IGlobalResponseDto {
    return { status: true, message: 'Success get grooming options', data: GROOMING_OPTIONS };
  }
}

// Admins read reports through /admin/medical-history (grooming_detail is included there)
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CUSTOMER)
@Controller('/user/grooming-reports')
export class UserGroomingReportController {
  constructor(private readonly groomingService: GroomingService) {}

  @Get('/list')
  async getList(
    @Request() req: any,
    @Query() query: CGetGroomingReportListDto,
  ): Promise<IGlobalResponseDto> {
    const result = await this.groomingService.getReportList(req.user.id, query);
    return {
      status: true,
      message: 'Success get grooming reports',
      data: result.data,
      pagination: result.pagination,
    };
  }

  @Get('/detail/:id')
  async getDetail(@Request() req: any, @Param('id') id: string): Promise<IGlobalResponseDto> {
    const result = await this.groomingService.getReportDetail(req.user.id, id);
    return { status: true, message: 'Success get grooming report detail', data: result };
  }
}
