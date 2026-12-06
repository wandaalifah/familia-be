import { Controller, Get, Param, Query, Request, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { UserService } from "./user.service";
import { CGetUserPetMedicalRecordsDto } from "./dto/get-pet-medical-records.dto";
import { JwtAuthGuard } from "../auth/guard/jwt-auth.guard";
import { RolesGuard } from "../auth/guard/roles.guard";
import { Roles } from "../auth/guard/roles.decorator";
import { IGlobalResponseDto } from "../../common/dto/response.dto";

// Pets (and their records) of the signed-in customer only
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CUSTOMER)
@Controller('/user/pets')
export class UserPetsController {
  constructor(private readonly userService: UserService) {}

  @Get()
  async getUserPets(@Request() req: any): Promise<IGlobalResponseDto> {
    const result = await this.userService.getUserPets(req.user.id);
    return { status: true, message: 'Success get user pets', data: result };
  }

  @Get(':id')
  async getUserPetDetail(
    @Request() req: any,
    @Param('id') id: string,
  ): Promise<IGlobalResponseDto> {
    const result = await this.userService.getUserPetDetail(req.user.id, id);
    return { status: true, message: 'Success get pet detail', data: result };
  }

  @Get(':id/medical-records')
  async getUserPetMedicalRecords(
    @Request() req: any,
    @Param('id') id: string,
    @Query() query: CGetUserPetMedicalRecordsDto,
  ): Promise<IGlobalResponseDto> {
    const result = await this.userService.getUserPetMedicalRecords(req.user.id, id, query);
    return {
      status: true,
      message: 'Success get pet medical records',
      data: result.data,
      pagination: result.pagination,
    };
  }

  @Get(':id/vaccines')
  async getUserPetVaccines(
    @Request() req: any,
    @Param('id') id: string,
  ): Promise<IGlobalResponseDto> {
    const result = await this.userService.getUserPetVaccines(req.user.id, id);
    return { status: true, message: 'Success get pet vaccines', data: result };
  }
}
