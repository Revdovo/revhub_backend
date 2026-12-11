import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OrderAppointmentDto, OrderTransitionDto } from '../../../src/orders/orders.dto';
import {
  CatalogQueryDto,
  ConvertHoldToOrderDto,
  HoldExtendDto,
  HoldListQueryDto,
  HoldVehicleDto,
  InventoryQueryDto,
} from '../../../src/inventory/inventory.dto';

describe('Orders & Inventory DTO Validation', () => {
  it('validates OrderTransitionDto and OrderAppointmentDto', async () => {
    // Arrange
    const validTransition = plainToInstance(OrderTransitionDto, { status: 'DEPOSITED', reason: 'Paid deposit' });
    const invalidTransition = plainToInstance(OrderTransitionDto, { status: 'SHIPPED' });
    const validAppointment = plainToInstance(OrderAppointmentDto, { startsAt: '2026-06-01T09:00:00Z' });
    const invalidAppointment = plainToInstance(OrderAppointmentDto, { startsAt: 'not-a-date' });

    // Act & Assert
    expect(await validate(validTransition)).toHaveLength(0);
    expect((await validate(invalidTransition)).length).toBeGreaterThan(0);
    expect(await validate(validAppointment)).toHaveLength(0);
    expect((await validate(invalidAppointment)).length).toBeGreaterThan(0);
  });

  it('validates CatalogQueryDto and InventoryQueryDto filters and numeric transforms', async () => {
    // Arrange
    const validCatalog = plainToInstance(CatalogQueryDto, {
      q: 'Honda Vision',
      brand: 'Honda',
      category: 'SCOOTER',
      minPrice: '20000000',
      maxPrice: '60000000',
      sort: 'price_asc',
      page: '2',
      pageSize: '20',
    });
    const invalidCatalog = plainToInstance(CatalogQueryDto, {
      brand: 'UnknownBrand',
      page: '0',
    });
    const validInv = plainToInstance(InventoryQueryDto, {
      modelId: '11111111-1111-1111-1111-111111111111',
      status: 'AVAILABLE',
      page: '1',
      pageSize: '50',
    });

    // Act & Assert
    expect(await validate(validCatalog)).toHaveLength(0);
    expect(validCatalog.minPrice).toBe(20000000);
    expect((await validate(invalidCatalog)).length).toBeGreaterThan(0);
    expect(await validate(validInv)).toHaveLength(0);
  });

  it('validates HoldVehicleDto, HoldExtendDto, HoldListQueryDto, and ConvertHoldToOrderDto', async () => {
    // Arrange
    const validHold = plainToInstance(HoldVehicleDto, {
      customerName: 'Nguyễn Văn A',
      customerPhone: '0901234567',
      durationHours: '48',
    });
    const invalidHold = plainToInstance(HoldVehicleDto, {
      customerName: 'A',
      customerPhone: 'abc',
      durationHours: '12',
    });
    const validExtend = plainToInstance(HoldExtendDto, { additionalHours: '24' });
    const validList = plainToInstance(HoldListQueryDto, { status: 'ACTIVE', page: '1', pageSize: '10' });
    const validConvert = plainToInstance(ConvertHoldToOrderDto, {
      province: 'Hà Nội',
      paperworkPackage: 'FULL',
      identityNumber: '079200012345',
    });

    // Act & Assert
    expect(await validate(validHold)).toHaveLength(0);
    expect((await validate(invalidHold)).length).toBeGreaterThan(0);
    expect(await validate(validExtend)).toHaveLength(0);
    expect(await validate(validList)).toHaveLength(0);
    expect(await validate(validConvert)).toHaveLength(0);
  });
});
