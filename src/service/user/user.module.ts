import { Module } from "@nestjs/common";
import { UserController } from "./user.controller";
import { UserPetsController } from "./user-pets.controller";
import { UserCouponsController } from "./user-coupons.controller";
import { UserRedemptionsController } from "./user-redemptions.controller";
import { UserService } from "./user.service";

@Module({
  controllers: [UserController, UserPetsController, UserCouponsController, UserRedemptionsController],
  providers: [UserService],
})
export class UserModule {}
