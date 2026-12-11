import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthGuard } from '../../src/common/auth/auth.guard';
import { RolesGuard } from '../../src/common/auth/roles.guard';
import { ApiExceptionFilter } from '../../src/common/errors/api-exception.filter';
import { SupabaseService } from '../../src/common/supabase/supabase.service';
import { HoldsController } from '../../src/inventory/holds.controller';
import { InventoryService } from '../../src/inventory/inventory.service';
import { OrdersController } from '../../src/orders/orders.controller';
import { OrdersService } from '../../src/orders/orders.service';

describe('Backend Integration: Authentication & RBAC Isolation', () => {
  let app: INestApplication;
  const usersByToken: Record<string, { id: string; role: 'CUSTOMER' | 'SELLER' | 'ADMIN' }> = {
    'customer-token': { id: '11111111-1111-4111-8111-111111111111', role: 'CUSTOMER' },
    'seller-token': { id: '22222222-2222-4222-8222-222222222222', role: 'SELLER' },
    'admin-token': { id: '33333333-3333-4333-8333-333333333333', role: 'ADMIN' },
  };

  const mockOrdersService = {
    listStaffOrders: jest.fn().mockResolvedValue({ data: [], page: 1, pageSize: 20, total: 0 }),
    staffOrderDetail: jest.fn(),
    transition: jest.fn(),
    recordDealerBalance: jest.fn(),
  };

  const mockInventoryService = {
    listHolds: jest.fn().mockResolvedValue({ data: [], page: 1, pageSize: 20, total: 0 }),
    createHold: jest.fn(),
    holdById: jest.fn(),
    extendHold: jest.fn().mockResolvedValue({ hold_id: 'h-1', extended: true }),
    convertHoldToOrder: jest.fn(),
    releaseHold: jest.fn(),
  };

  beforeAll(async () => {
    const mockSupabase = {
      client: {
        auth: {
          getUser: jest.fn(async (token: string) => {
            const found = usersByToken[token];
            return found ? { data: { user: { id: found.id } }, error: null } : { data: { user: null }, error: { message: 'Invalid' } };
          }),
        },
        from: jest.fn(() => ({
          select: () => ({
            eq: (_col: string, id: string) => ({
              is: () => ({
                maybeSingle: async () => {
                  const found = Object.values(usersByToken).find((u) => u.id === id);
                  return { data: found ? { role: found.role } : null, error: null };
                },
              }),
            }),
          }),
        })),
      },
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [OrdersController, HoldsController],
      providers: [
        { provide: SupabaseService, useValue: mockSupabase },
        { provide: OrdersService, useValue: mockOrdersService },
        { provide: InventoryService, useValue: mockInventoryService },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests to protected staff endpoints with 401', async () => {
    // Act
    const res = await request(app.getHttpServer()).get('/api/staff/orders');

    // Assert
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'FORBIDDEN' });
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('blocks CUSTOMER from accessing /api/staff/orders and /api/staff/holds with 403', async () => {
    // Act
    const ordersRes = await request(app.getHttpServer())
      .get('/api/staff/orders')
      .set('Authorization', 'Bearer customer-token');
    const holdsRes = await request(app.getHttpServer())
      .get('/api/staff/holds')
      .set('Authorization', 'Bearer customer-token');

    // Assert
    expect(ordersRes.status).toBe(403);
    expect(holdsRes.status).toBe(403);
  });

  it('allows SELLER to list orders/holds but blocks SELLER from ADMIN-only direct hold extension', async () => {
    // Arrange
    const holdId = '44444444-4444-4444-8444-444444444444';

    // Act
    const listRes = await request(app.getHttpServer())
      .get('/api/staff/orders')
      .set('Authorization', 'Bearer seller-token');
    const extendBySeller = await request(app.getHttpServer())
      .patch(`/api/staff/holds/${holdId}/extend`)
      .set('Authorization', 'Bearer seller-token')
      .send({ additionalHours: 24 });
    const extendByAdmin = await request(app.getHttpServer())
      .patch(`/api/staff/holds/${holdId}/extend`)
      .set('Authorization', 'Bearer admin-token')
      .send({ additionalHours: 24 });

    // Assert
    expect(listRes.status).toBe(200);
    expect(extendBySeller.status).toBe(403);
    expect(extendByAdmin.status).toBe(200);
    expect(extendByAdmin.body).toEqual({ hold_id: 'h-1', extended: true });
  });
});
