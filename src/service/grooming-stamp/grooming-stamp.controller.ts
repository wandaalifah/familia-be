import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { GroomingStampService } from './grooming-stamp.service';
import { CCreateManualStampDto, CVoidStampDto } from './dto/stamp.dto';
import { JwtAuthGuard } from '../auth/guard/jwt-auth.guard';
import { RolesGuard } from '../auth/guard/roles.guard';
import { Roles } from '../auth/guard/roles.decorator';
import { IGlobalResponseDto } from '../../common/dto/response.dto';

// The signed-in customer's own stamp card
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CUSTOMER)
@Controller('/user/grooming-stamps')
export class UserGroomingStampController {
  constructor(private readonly stampService: GroomingStampService) {}

  @Get()
  async getMyStamps(@Request() req: any): Promise<IGlobalResponseDto> {
    const result = await this.stampService.getMyProgress(req.user.id);
    return {
      status: true,
      message: 'Success get grooming stamps',
      data: result,
    };
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('/admin/grooming-stamps')
export class AdminGroomingStampController {
  constructor(private readonly stampService: GroomingStampService) {}

  @Get('/owner/:userId')
  async getOwnerStamps(
    @Param('userId') userId: string,
  ): Promise<IGlobalResponseDto> {
    const result = await this.stampService.getOwnerProgress(userId);
    return {
      status: true,
      message: 'Success get grooming stamps',
      data: result,
    };
  }

  @Post()
  async createManualStamp(
    @Request() req: any,
    @Body() body: CCreateManualStampDto,
  ): Promise<IGlobalResponseDto> {
    const result = await this.stampService.createManualStamp(req.user.id, body);
    return {
      status: true,
      message: 'Success add grooming stamp',
      data: result,
    };
  }

  @Post('/:id/void')
  async voidStamp(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: CVoidStampDto,
  ): Promise<IGlobalResponseDto> {
    const result = await this.stampService.voidStamp(req.user.id, id, body);
    return {
      status: true,
      message: 'Success void grooming stamp',
      data: result,
    };
  }
}
