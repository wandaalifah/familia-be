import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ZodValidationPipe } from 'nestjs-zod';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/guard/jwt-auth.guard';
import { RolesGuard } from '../auth/guard/roles.guard';
import { UserController } from './user.controller';
import { UserPetsController } from './user-pets.controller';
import { UserCouponsController } from './user-coupons.controller';
import { UserRedemptionsController } from './user-redemptions.controller';
import { UserService } from './user.service';
import { ROLES_KEY } from '../auth/guard/roles.decorator';

const USER_ID = 'user-1';
const EMPTY_PAGE = { data: [], pagination: { current_page: 1, total_page: 0, total_data: 0, next: null, prev: null } };

describe('member endpoints (HTTP)', () => {
  let app: INestApplication;
  let roleAllowed = true;

  const service = {
    getProfile: jest.fn(),
    getUserPointsSummary: jest.fn(),
    getUserPets: jest.fn(),
    getUserPetDetail: jest.fn(),
    getUserPetMedicalRecords: jest.fn(),
    getUserPetVaccines: jest.fn(),
    getUserCoupons: jest.fn(),
    getUserRedemptions: jest.fn(),
    redeemUserCoupon: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [UserController, UserPetsController, UserCouponsController, UserRedemptionsController],
      providers: [{ provide: UserService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          context.switchToHttp().getRequest().user = { id: USER_ID };
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => roleAllowed })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ZodValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    roleAllowed = true;
    Object.values(service).forEach((fn) => fn.mockReset());
    service.getUserPetMedicalRecords.mockResolvedValue(EMPTY_PAGE);
    service.getUserCoupons.mockResolvedValue(EMPTY_PAGE);
    service.getUserRedemptions.mockResolvedValue(EMPTY_PAGE);
  });

  describe('points', () => {
    it('returns the points summary of the signed-in user', async () => {
      service.getUserPointsSummary.mockResolvedValue({ points: 750 });

      const response = await request(app.getHttpServer()).get('/user/points').expect(200);

      expect(service.getUserPointsSummary).toHaveBeenCalledWith(USER_ID);
      expect(response.body).toMatchObject({ status: true, data: { points: 750 } });
    });
  });

  describe('pets', () => {
    it('lists the pets of the signed-in user', async () => {
      service.getUserPets.mockResolvedValue([{ id: 'pet-1' }]);

      const response = await request(app.getHttpServer()).get('/user/pets').expect(200);

      expect(service.getUserPets).toHaveBeenCalledWith(USER_ID);
      expect(response.body.data).toEqual([{ id: 'pet-1' }]);
    });

    it('routes /user/pets/:id to the detail, not to the records', async () => {
      service.getUserPetDetail.mockResolvedValue({ id: 'pet-9' });

      await request(app.getHttpServer()).get('/user/pets/pet-9').expect(200);

      expect(service.getUserPetDetail).toHaveBeenCalledWith(USER_ID, 'pet-9');
      expect(service.getUserPetMedicalRecords).not.toHaveBeenCalled();
    });

    it('passes the parsed record filters and returns the pagination', async () => {
      const response = await request(app.getHttpServer())
        .get('/user/pets/pet-9/medical-records?page=2&limit=5&type=VACCINE&startDate=2026-01-01')
        .expect(200);

      expect(service.getUserPetMedicalRecords).toHaveBeenCalledWith(
        USER_ID,
        'pet-9',
        expect.objectContaining({
          page: 2,
          limit: 5,
          type: 'VACCINE',
          startDate: '2026-01-01',
          sort_order: 'desc',
        }),
      );
      expect(response.body.pagination).toBeDefined();
    });

    it.each([
      ['a limit above 100', 'limit=101'],
      ['an unknown record type', 'type=NOPE'],
      ['an unreadable date', 'endDate=not-a-date'],
      ['an unknown sort order', 'sort_order=sideways'],
    ])('rejects %s before touching the service', async (_name, queryString) => {
      await request(app.getHttpServer())
        .get(`/user/pets/pet-9/medical-records?${queryString}`)
        .expect(400);

      expect(service.getUserPetMedicalRecords).not.toHaveBeenCalled();
    });

    it('lists the vaccines of a pet of the signed-in user', async () => {
      service.getUserPetVaccines.mockResolvedValue([]);

      await request(app.getHttpServer()).get('/user/pets/pet-9/vaccines').expect(200);

      expect(service.getUserPetVaccines).toHaveBeenCalledWith(USER_ID, 'pet-9');
    });
  });

  describe('coupons', () => {
    it('applies the defaults of the card grid', async () => {
      await request(app.getHttpServer()).get('/user/coupons').expect(200);

      expect(service.getUserCoupons).toHaveBeenCalledWith(
        USER_ID,
        expect.objectContaining({ page: 1, limit: 12, sort_by: 'points_cost', sort_order: 'asc' }),
      );
    });

    it('reads redeemable_only as a real boolean', async () => {
      await request(app.getHttpServer()).get('/user/coupons?redeemable_only=true').expect(200);

      expect(service.getUserCoupons).toHaveBeenCalledWith(
        USER_ID,
        expect.objectContaining({ redeemable_only: true }),
      );
    });

    it.each([
      ['a non-boolean redeemable_only', 'redeemable_only=maybe'],
      ['a limit of zero', 'limit=0'],
      ['an unknown sort field', 'sort_by=secret_cost'],
    ])('rejects %s', async (_name, queryString) => {
      await request(app.getHttpServer()).get(`/user/coupons?${queryString}`).expect(400);

      expect(service.getUserCoupons).not.toHaveBeenCalled();
    });

    const KEY = '3f2b8c1e-5d4a-4e7b-9a10-aaaaaaaaaaaa';

    it('redeems for the signed-in user with the idempotency key, ignoring a userId in the body', async () => {
      service.redeemUserCoupon.mockResolvedValue({ balance: { points: 500 } });

      const response = await request(app.getHttpServer())
        .post('/user/coupons/coupon-1/redeem')
        .set('Idempotency-Key', KEY)
        .send({ userId: 'someone-else', points_cost: 1 })
        .expect(201);

      expect(service.redeemUserCoupon).toHaveBeenCalledWith(USER_ID, 'coupon-1', KEY);
      expect(response.body.data).toEqual({ balance: { points: 500 } });
    });

    it.each([
      ['is missing', undefined],
      ['is not a UUID', 'double-click'],
      ['is empty', ''],
    ])('rejects a redeem whose Idempotency-Key %s, before touching the service', async (_n, value) => {
      const req = request(app.getHttpServer()).post('/user/coupons/coupon-1/redeem');
      await (value === undefined ? req : req.set('Idempotency-Key', value)).expect(400);

      expect(service.redeemUserCoupon).not.toHaveBeenCalled();
    });
  });

  describe('my redeemed coupons', () => {
    it('lists the vouchers of the signed-in user with the default page size', async () => {
      const response = await request(app.getHttpServer()).get('/user/redemptions').expect(200);

      expect(service.getUserRedemptions).toHaveBeenCalledWith(
        USER_ID,
        expect.objectContaining({ page: 1, limit: 10 }),
      );
      expect(response.body.pagination).toBeDefined();
    });

    it('filters by voucher status', async () => {
      await request(app.getHttpServer()).get('/user/redemptions?status=USED').expect(200);

      expect(service.getUserRedemptions).toHaveBeenCalledWith(
        USER_ID,
        expect.objectContaining({ status: 'USED' }),
      );
    });

    it.each([
      ['an unknown status', 'status=PENDING'],
      ['a limit above 100', 'limit=101'],
    ])('rejects %s', async (_name, queryString) => {
      await request(app.getHttpServer()).get(`/user/redemptions?${queryString}`).expect(400);

      expect(service.getUserRedemptions).not.toHaveBeenCalled();
    });
  });

  describe('role metadata', () => {
    // The guards are mocked above, so check that the real decorators still demand CUSTOMER
    it.each([
      ['UserPetsController', UserPetsController],
      ['UserCouponsController', UserCouponsController],
      ['UserRedemptionsController', UserRedemptionsController],
    ])('%s demands the customer role on every route', (_name, controller) => {
      expect(Reflect.getMetadata(ROLES_KEY, controller)).toEqual(['CUSTOMER']);
    });

    it('UserController demands the customer role on the points summary', () => {
      expect(Reflect.getMetadata(ROLES_KEY, UserController.prototype.getUserPointsSummary)).toEqual([
        'CUSTOMER',
      ]);
    });
  });

  describe('access', () => {
    it.each([
      ['GET', '/user/points'],
      ['GET', '/user/pets'],
      ['GET', '/user/pets/pet-1'],
      ['GET', '/user/pets/pet-1/medical-records'],
      ['GET', '/user/pets/pet-1/vaccines'],
      ['GET', '/user/coupons'],
      ['GET', '/user/redemptions'],
      ['POST', '/user/coupons/coupon-1/redeem'],
    ])('blocks %s %s for users without the customer role', async (method, path) => {
      roleAllowed = false;

      const server = request(app.getHttpServer());
      await (method === 'POST' ? server.post(path) : server.get(path)).expect(403);

      Object.values(service).forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });
  });
});
