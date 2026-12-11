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

describe('Backend Integration: Orders & Holds Lifecycle HTTP Pipeline', () => {
  let app: INestApplication;
  const sellerId = '22222222-2222-4222-8222-222222222222';
  const vehicleId = '55555555-5555-4555-8555-555555555555';
  const holdId = '66666666-6666-4666-8666-666666666666';
  const orderId = '77777777-7777-4777-8777-777777777777';

  const mockOrdersService = {
    listStaffOrders: jest.fn(),
    staffOrderDetail: jest.fn(),
    transition: jest.fn().mockResolvedValue({ id: orderId, status: 'DOCS_PROCESSING' }),
    recordDealerBalance: jest.fn().mockResolvedValue({ id: orderId, paid: true }),
  };

  const mockInventoryService = {
    listHolds: jest.fn(),
    createHold: jest.fn().mockResolvedValue({ hold_id: holdId, status: 'ACTIVE' }),
    holdById: jest.fn(),
    extendHold: jest.fn(),
    convertHoldToOrder: jest.fn().mockResolvedValue({ order_id: orderId, order_code: 'ORD-2026-001', status: 'DEPOSITED' }),
    releaseHold: jest.fn().mockResolvedValue({ hold_id: holdId, status: 'RELEASED' }),
  };

  beforeAll(async () => {
    const mockSupabase = {
      client: {
        auth: {
          getUser: jest.fn().mockResolvedValue({ data: { user: { id: sellerId } }, error: null }),
        },
        from: jest.fn(() => ({
          select: () => ({
            eq: () => ({
              is: () => ({
                maybeSingle: async () => ({ data: { role: 'SELLER' }, error: null }),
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

  it('creates a vehicle hold and converts it to a showroom order', async () => {
    // Act: Create hold
    const holdRes = await request(app.getHttpServer())
      .post(`/api/staff/vehicles/${vehicleId}/holds`)
      .set('Authorization', 'Bearer seller-jwt')
      .send({ customerName: 'Trần Văn B', customerPhone: '0912345678', durationHours: 48 });

    // Act: Convert hold to order
    const convertRes = await request(app.getHttpServer())
      .post(`/api/staff/holds/${holdId}/convert-to-order`)
      .set('Authorization', 'Bearer seller-jwt')
      .send({ province: 'TP. Hồ Chí Minh', paperworkPackage: 'FULL' });

    // Assert
    expect(holdRes.status).toBe(201);
    expect(holdRes.body).toEqual({ hold_id: holdId, status: 'ACTIVE' });
    expect(convertRes.status).toBe(201);
    expect(convertRes.body).toMatchObject({ order_id: orderId, status: 'DEPOSITED' });
  });

  it('rejects invalid hold duration and missing Idempotency-Key on balance payment with 400 fieldErrors', async () => {
    // Act
    const badHold = await request(app.getHttpServer())
      .post(`/api/staff/vehicles/${vehicleId}/holds`)
      .set('Authorization', 'Bearer seller-jwt')
      .send({ customerName: 'B', customerPhone: 'invalid', durationHours: 12 });

    const missingKey = await request(app.getHttpServer())
      .post(`/api/staff/orders/${orderId}/balance-payment`)
      .set('Authorization', 'Bearer seller-jwt');

    const validBalance = await request(app.getHttpServer())
      .post(`/api/staff/orders/${orderId}/balance-payment`)
      .set('Authorization', 'Bearer seller-jwt')
      .set('Idempotency-Key', 'balance-key-2026-001');

    // Assert
    expect(badHold.status).toBe(400);
    expect(badHold.body.fieldErrors).toBeDefined();
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.fieldErrors?.idempotencyKey).toBeDefined();
    expect(validBalance.status).toBe(201);
    expect(validBalance.body).toEqual({ id: orderId, paid: true });
  });

  it('validates order status transitions and rejects unknown statuses', async () => {
    // Act
    const invalid = await request(app.getHttpServer())
      .patch(`/api/staff/orders/${orderId}/status`)
      .set('Authorization', 'Bearer seller-jwt')
      .send({ status: 'UNKNOWN_STATUS' });

    const valid = await request(app.getHttpServer())
      .patch(`/api/staff/orders/${orderId}/status`)
      .set('Authorization', 'Bearer seller-jwt')
      .send({ status: 'DOCS_PROCESSING' });

    // Assert
    expect(invalid.status).toBe(400);
    expect(valid.status).toBe(200);
    expect(valid.body).toEqual({ id: orderId, status: 'DOCS_PROCESSING' });
  });
});
