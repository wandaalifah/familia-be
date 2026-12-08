import { Controller, Get, Query, Request, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { UserService } from "./user.service";
import { CGetUserRedemptionsDto } from "./dto/get-redemptions.dto";
import { JwtAuthGuard } from "../auth/guard/jwt-auth.guard";
import { RolesGuard } from "../auth/guard/roles.guard";
import { Roles } from "../auth/guard/roles.decorator";
import { IGlobalResponseDto } from "../../common/dto/response.dto";

// "My coupons": what the signed-in customer redeemed and still has to show at the cashier
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CUSTOMER)
@Controller('/user/redemptions')
export class UserRedemptionsController {
  constructor(private readonly userService: UserService) {}

  @Get()
  async getUserRedemptions(
    @Request() req: any,
    @Query() query: CGetUserRedemptionsDto,
  ): Promise<IGlobalResponseDto> {
    const result = await this.userService.getUserRedemptions(req.user.id, query);
    return {
      status: true,
      message: 'Success get redeemed coupons',
      data: result.data,
      pagination: result.pagination,
    };
  }
}
