import { Module } from "@nestjs/common";
import { UserController } from "./user.controller";
import { UserPetsController } from "./user-pets.controller";
import { UserCouponsController } from "./user-coupons.controller";
import { UserService } from "./user.service";

@Module({
  controllers: [UserController, UserPetsController, UserCouponsController],
  providers: [UserService],
})
export class UserModule {}
