import { BadRequestException, Controller, Get, Headers, Param, Post, Query, Request, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { Role } from "@prisma/client";
import { UserService } from "./user.service";
import { CGetUserCouponsDto } from "./dto/get-coupons.dto";
import { JwtAuthGuard } from "../auth/guard/jwt-auth.guard";
import { RolesGuard } from "../auth/guard/roles.guard";
import { Roles } from "../auth/guard/roles.decorator";
import { IGlobalResponseDto } from "../../common/dto/response.dto";

const idempotencyKeySchema = z.string().uuid();

// Coupons a customer can redeem with their own points
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CUSTOMER)
@Controller('/user/coupons')
export class UserCouponsController {
  constructor(private readonly userService: UserService) {}

  @Get()
  async getUserCoupons(
    @Request() req: any,
    @Query() query: CGetUserCouponsDto,
  ): Promise<IGlobalResponseDto> {
    const result = await this.userService.getUserCoupons(req.user.id, query);
    return {
      status: true,
      message: 'Success get coupons',
      data: result.data,
      pagination: result.pagination,
    };
  }

  // The client sends one Idempotency-Key per redeem attempt and reuses it when it retries, so a
  // double click or a retry returns the same voucher instead of spending the points again.
  @Post(':id/redeem')
  async redeemUserCoupon(
    @Request() req: any,
    @Param('id') id: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<IGlobalResponseDto> {
    const key = idempotencyKeySchema.safeParse(idempotencyKey);
    if (!key.success) {
      throw new BadRequestException('Idempotency-Key header is required and must be a UUID');
    }
    const result = await this.userService.redeemUserCoupon(req.user.id, id, key.data);
    return { status: true, message: 'Success redeem coupon', data: result };
  }
}
