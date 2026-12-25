import { Injectable } from "@nestjs/common";
import { PrismaService } from "src/common/prisma/prisma.service";
import { CUpdateProfileDto } from "./dto/update-profile.dto";
import { JUpdateProfileJob } from "./jobs/update-profile.job";
import { JGetProfileJob } from "./jobs/get-profile.job";
import { JGetUserPetsJob } from "./jobs/get-pets.job";
import { JGetUserPointsHistoryJob } from "./jobs/get-points-history.job";
import { CGetUserPointsHistoryDto } from "./dto/get-points-history.dto";
import { JGetUserPointsSummaryJob } from "./jobs/get-points-summary.job";
import { JGetUserPetDetailJob } from "./jobs/get-pet-detail.job";
import { JGetUserPetMedicalRecordsJob } from "./jobs/get-pet-medical-records.job";
import { CGetUserPetMedicalRecordsDto } from "./dto/get-pet-medical-records.dto";
import { JGetUserPetVaccinesJob } from "./jobs/get-pet-vaccines.job";
import { JGetUserCouponsJob } from "./jobs/get-coupons.job";
import { JRedeemUserCouponJob } from "./jobs/redeem-coupon.job";
import { CGetUserCouponsDto } from "./dto/get-coupons.dto";
import { JGetUserRedemptionsJob } from "./jobs/get-redemptions.job";
import { CGetUserRedemptionsDto } from "./dto/get-redemptions.dto";

@Injectable()
export class UserService {
  constructor(private readonly prisma: PrismaService) {}

  getProfile = (userId: string) => JGetProfileJob(this.prisma, userId);

  getUserPets = (userId: string) => JGetUserPetsJob(this.prisma, userId);

  getUserPetDetail = (
    userId: string,
    petId: string,
  ) => JGetUserPetDetailJob(this.prisma, userId, petId);

  getUserPetMedicalRecords = (
    userId: string,
    petId: string,
    query: CGetUserPetMedicalRecordsDto,
  ) => JGetUserPetMedicalRecordsJob(this.prisma, userId, petId, query);

  getUserPetVaccines = (
    userId: string,
    petId: string,
  ) => JGetUserPetVaccinesJob(this.prisma, userId, petId);

  getUserPointsSummary = (
    userId: string,
  ) => JGetUserPointsSummaryJob(this.prisma, userId);

  getUserCoupons = (
    userId: string,
    query: CGetUserCouponsDto,
  ) => JGetUserCouponsJob(this.prisma, userId, query);

  getUserRedemptions = (
    userId: string,
    query: CGetUserRedemptionsDto,
  ) => JGetUserRedemptionsJob(this.prisma, userId, query);

  redeemUserCoupon = (
    userId: string,
    couponId: string,
    idempotencyKey: string,
  ) => JRedeemUserCouponJob(this.prisma, userId, couponId, idempotencyKey);

  getUserPointsHistory = (
    userId: string,
    query: CGetUserPointsHistoryDto,
  ) => JGetUserPointsHistoryJob(this.prisma, userId, query);

  updateProfile = (
    userId: string,
    body: CUpdateProfileDto,
  ) => JUpdateProfileJob(this.prisma, userId, body);
}
