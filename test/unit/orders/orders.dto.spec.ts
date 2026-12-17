import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OrderAppointmentDto, OrderTransitionDto } from '../../../src/orders/orders.dto';
import {
  CatalogQueryDto,
  ConvertHoldToOrderDto,
  HoldExtendDto,
  HoldVehicleDto,
  InventoryQueryDto,
} from '../../../src/inventory/inventory.dto';

describe('Orders & Inventory DTO Validation', () => {
  it('accepts valid OrderTransitionDto statuses and optional reason', async () => {
    const dto = plainToInstance(OrderTransitionDto, { status: 'DOCS_PROCESSING', reason: 'Đã nhận hồ sơ' });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects invalid OrderTransitionDto status and overly long reason', async () => {
    const badStatus = plainToInstance(OrderTransitionDto, { status: 'INVALID' });
    expect((await validate(badStatus)).length).toBeGreaterThan(0);

    const longReason = plainToInstance(OrderTransitionDto, { status: 'CANCELLED', reason: 'x'.repeat(501) });
    expect((await validate(longReason)).length).toBeGreaterThan(0);
  });

  it('validates OrderAppointmentDto ISO date string', async () => {
    expect(await validate(plainToInstance(OrderAppointmentDto, { startsAt: '2026-07-01T09:00:00Z' }))).toHaveLength(0);
    expect((await validate(plainToInstance(OrderAppointmentDto, { startsAt: 'invalid-date' }))).length).toBeGreaterThan(0);
  });

  it('validates CatalogQueryDto brand, category, and pagination bounds', async () => {
    const valid = plainToInstance(CatalogQueryDto, { brand: 'Honda', category: 'SCOOTER', minPrice: '10000000', page: '1', pageSize: '20' });
    expect(await validate(valid)).toHaveLength(0);

    const badBrand = plainToInstance(CatalogQueryDto, { brand: 'UnknownBrand' });
    expect((await validate(badBrand)).length).toBeGreaterThan(0);
  });

  it('validates InventoryQueryDto UUID modelId and status', async () => {
    const valid = plainToInstance(InventoryQueryDto, {
      modelId: '11111111-1111-4111-8111-111111111111',
      status: 'AVAILABLE',
    });
    expect(await validate(valid)).toHaveLength(0);
    expect((await validate(plainToInstance(InventoryQueryDto, { modelId: 'not-a-uuid' }))).length).toBeGreaterThan(0);
  });

  it('validates HoldVehicleDto phone pattern and durationHours enum', async () => {
    const valid = plainToInstance(HoldVehicleDto, { customerName: 'Lê Minh', customerPhone: '0901234567', durationHours: 48 });
    expect(await validate(valid)).toHaveLength(0);
    expect((await validate(plainToInstance(HoldVehicleDto, { customerName: 'A', customerPhone: 'abc', durationHours: 12 }))).length).toBeGreaterThan(0);
  });

  it('validates HoldExtendDto and ConvertHoldToOrderDto', async () => {
    expect(await validate(plainToInstance(HoldExtendDto, { additionalHours: 72 }))).toHaveLength(0);
    expect((await validate(plainToInstance(HoldExtendDto, { additionalHours: 10 }))).length).toBeGreaterThan(0);
    expect(await validate(plainToInstance(ConvertHoldToOrderDto, { paperworkPackage: 'FULL' }))).toHaveLength(0);
  });
});
