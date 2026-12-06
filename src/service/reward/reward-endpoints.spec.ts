import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ZodValidationPipe } from 'nestjs-zod';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/guard/jwt-auth.guard';
import { RolesGuard } from '../auth/guard/roles.guard';
import { ROLES_KEY } from '../auth/guard/roles.decorator';
import { RewardController } from './reward.controller';
import { RewardService } from './reward.service';

const ADMIN_ID = 'admin-1';
const EMPTY_PAGE = { data: [], pagination: { current_page: 1, total_page: 0, total_data: 0, next: null, prev: null } };

describe('reward endpoints (HTTP)', () => {
  let app: INestApplication;
  let roleAllowed = true;

  const service = {
    getRewardList: jest.fn(),
    createReward: jest.fn(),
    updateReward: jest.fn(),
    getRedemptionList: jest.fn(),
    getRedemptionByCode: jest.fn(),
    useRedemption: jest.fn(),
    exportRedemption: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [RewardController],
      providers: [{ provide: RewardService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          context.switchToHttp().getRequest().user = { id: ADMIN_ID };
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
    service.getRewardList.mockResolvedValue(EMPTY_PAGE);
    service.getRedemptionList.mockResolvedValue(EMPTY_PAGE);
  });

  describe('coupons the customers can redeem', () => {
    it('creates a coupon that is active unless the admin says otherwise', async () => {
      service.createReward.mockResolvedValue({ id: 'c1' });

      await request(app.getHttpServer())
        .post('/admin/reward/create')
        .send({ title: 'Free Grooming', points_cost: 500 })
        .expect(201);

      expect(service.createReward).toHaveBeenCalledWith(
        expect.not.objectContaining({ is_active: false }),
      );
    });

    it('creates a coupon that starts switched off', async () => {
      service.createReward.mockResolvedValue({ id: 'c1' });

      await request(app.getHttpServer())
        .post('/admin/reward/create')
        .send({ title: 'Draft', points_cost: 100, is_active: false })
        .expect(201);

      expect(service.createReward).toHaveBeenCalledWith(
        expect.objectContaining({ is_active: false }),
      );
    });

    it('switches a coupon on or off', async () => {
      service.updateReward.mockResolvedValue({ id: 'c1' });

      await request(app.getHttpServer())
        .patch('/admin/reward/update/c1')
        .send({ is_active: false })
        .expect(200);

      expect(service.updateReward).toHaveBeenCalledWith('c1', { is_active: false });
    });

    it('rejects a non-boolean is_active', async () => {
      await request(app.getHttpServer())
        .patch('/admin/reward/update/c1')
        .send({ is_active: 'maybe' })
        .expect(400);

      expect(service.updateReward).not.toHaveBeenCalled();
    });

    it('filters the coupon list by is_active as a real boolean', async () => {
      await request(app.getHttpServer()).get('/admin/reward/list?is_active=false').expect(200);

      expect(service.getRewardList).toHaveBeenCalledWith(
        expect.objectContaining({ is_active: false }),
      );
    });

    it('rejects an unreadable is_active filter', async () => {
      await request(app.getHttpServer()).get('/admin/reward/list?is_active=nope').expect(400);

      expect(service.getRewardList).not.toHaveBeenCalled();
    });
  });

  describe('vouchers at the cashier', () => {
    it('looks a voucher up by its code', async () => {
      service.getRedemptionByCode.mockResolvedValue({ id: 'red-1' });

      const response = await request(app.getHttpServer())
        .get('/admin/reward/redemptions/code/fvc-aaaa-bbbb')
        .expect(200);

      expect(service.getRedemptionByCode).toHaveBeenCalledWith('fvc-aaaa-bbbb');
      expect(response.body.data).toEqual({ id: 'red-1' });
    });

    it('marks a voucher as used by the signed-in admin', async () => {
      service.useRedemption.mockResolvedValue({ id: 'red-1', status: 'USED' });

      const response = await request(app.getHttpServer())
        .patch('/admin/reward/redemptions/red-1/use')
        .expect(200);

      expect(service.useRedemption).toHaveBeenCalledWith('red-1', ADMIN_ID);
      expect(response.body.data).toMatchObject({ status: 'USED' });
    });

    it('does not take the admin id from the request body', async () => {
      service.useRedemption.mockResolvedValue({ id: 'red-1' });

      await request(app.getHttpServer())
        .patch('/admin/reward/redemptions/red-1/use')
        .send({ used_by: 'someone-else' })
        .expect(200);

      expect(service.useRedemption).toHaveBeenCalledWith('red-1', ADMIN_ID);
    });

    it('filters the redemption list by voucher status', async () => {
      await request(app.getHttpServer()).get('/admin/reward/redemptions?status=ACTIVE').expect(200);

      expect(service.getRedemptionList).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'ACTIVE' }),
      );
    });

    it('rejects an unknown voucher status', async () => {
      await request(app.getHttpServer()).get('/admin/reward/redemptions?status=PENDING').expect(400);

      expect(service.getRedemptionList).not.toHaveBeenCalled();
    });

    it('still routes the export before the voucher routes', async () => {
      service.exportRedemption.mockResolvedValue(Buffer.from('x'));

      await request(app.getHttpServer()).get('/admin/reward/redemptions/export').expect(200);

      expect(service.exportRedemption).toHaveBeenCalled();
      expect(service.getRedemptionByCode).not.toHaveBeenCalled();
    });
  });

  describe('access', () => {
    it('demands the admin role on every route (real decorator, not the mocked guard)', () => {
      expect(Reflect.getMetadata(ROLES_KEY, RewardController)).toEqual(['ADMIN']);
    });

    it.each([
      ['GET', '/admin/reward/redemptions/code/FVC-AAAA-BBBB'],
      ['PATCH', '/admin/reward/redemptions/red-1/use'],
    ])('blocks %s %s for users without the admin role', async (method, path) => {
      roleAllowed = false;

      const server = request(app.getHttpServer());
      await (method === 'PATCH' ? server.patch(path) : server.get(path)).expect(403);

      expect(service.getRedemptionByCode).not.toHaveBeenCalled();
      expect(service.useRedemption).not.toHaveBeenCalled();
    });
  });
});
