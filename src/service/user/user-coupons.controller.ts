import { Controller, Get, Param, Post, Query, Request, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { UserService } from "./user.service";
import { CGetUserCouponsDto } from "./dto/get-coupons.dto";
import { JwtAuthGuard } from "../auth/guard/jwt-auth.guard";
import { RolesGuard } from "../auth/guard/roles.guard";
import { Roles } from "../auth/guard/roles.decorator";
import { IGlobalResponseDto } from "../../common/dto/response.dto";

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

  @Post(':id/redeem')
  async redeemUserCoupon(
    @Request() req: any,
    @Param('id') id: string,
  ): Promise<IGlobalResponseDto> {
    const result = await this.userService.redeemUserCoupon(req.user.id, id);
    return { status: true, message: 'Success redeem coupon', data: result };
  }
}
