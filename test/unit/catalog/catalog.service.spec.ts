import { BadRequestException } from '@nestjs/common';
import { CatalogService } from '../../../src/catalog/catalog.service';
import type { CatalogRepository } from '../../../src/catalog/catalog.repository';
import type { CatalogQueryDto } from '../../../src/inventory/inventory.dto';

const sellableSpecs = {
  curbWeightKg: 94,
  lengthMm: 1871,
  widthMm: 686,
  heightMm: 1101,
  wheelbaseMm: 1255,
  seatHeightMm: 785,
  groundClearanceMm: 130,
  fuelTankL: 4.9,
  frontTire: '80/90-16',
  rearTire: '90/90-14',
};

describe('CatalogService', () => {
  const makeRepo = (override: Partial<CatalogRepository> = {}): CatalogRepository =>
    ({
      list: jest.fn().mockResolvedValue({
        data: [
          { id: '1', name: 'Vision', category: 'SCOOTER', specs: sellableSpecs },
          { id: '2', name: 'Incomplete', category: 'SCOOTER', specs: {} },
        ],
        total: 2,
        page: 1,
        pageSize: 1000,
      }),
      detail: jest.fn().mockResolvedValue({ id: '1', name: 'Vision' }),
      checkoutConfig: jest.fn().mockResolvedValue({ minDepositAmount: 2_000_000 }),
      reviews: jest.fn().mockResolvedValue([]),
      ...override,
    }) as unknown as CatalogRepository;

  it('rejects invalid price range where minPrice > maxPrice', () => {
    const svc = new CatalogService(makeRepo());
    expect(() => svc.list({ page: 1, pageSize: 20, sort: 'name_asc', minPrice: 50_000_000, maxPrice: 30_000_000 } as CatalogQueryDto)).toThrow(
      BadRequestException,
    );
  });

  it('filters out unsellable models missing physical specs', async () => {
    const svc = new CatalogService(makeRepo());
    const res = await svc.list({ page: 1, pageSize: 20, sort: 'name_asc' } as CatalogQueryDto);
    expect(res.data).toHaveLength(1);
    expect(res.data[0].id).toBe('1');
    expect(res.total).toBe(1);
  });

  it('paginates cached sellable results without extra repository calls', async () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ id: `${i + 1}`, name: `Bike ${i + 1}`, category: 'SCOOTER', specs: sellableSpecs }));
    const repo = makeRepo({ list: jest.fn().mockResolvedValue({ data: many, total: 5, page: 1, pageSize: 1000 }) });
    const svc = new CatalogService(repo);

    const p1 = await svc.list({ page: 1, pageSize: 2, sort: 'name_asc' } as CatalogQueryDto);
    const p2 = await svc.list({ page: 2, pageSize: 2, sort: 'name_asc' } as CatalogQueryDto);
    expect(p1.data.map((d) => d.id)).toEqual(['1', '2']);
    expect(p2.data.map((d) => d.id)).toEqual(['3', '4']);
    expect(repo.list).toHaveBeenCalledTimes(1);
  });

  it('fetches multi-page repository results when total > 1000', async () => {
    const page1 = Array.from({ length: 2 }, (_, i) => ({ id: `p1-${i}`, name: `A${i}`, category: 'ELECTRIC', specs: sellableSpecs }));
    const page2 = [{ id: 'p2-0', name: 'B0', category: 'ELECTRIC', specs: sellableSpecs }];
    const repo = makeRepo({
      list: jest
        .fn()
        .mockResolvedValueOnce({ data: page1, total: 1001, page: 1, pageSize: 1000 })
        .mockResolvedValueOnce({ data: page2, total: 1001, page: 2, pageSize: 1000 }),
    });
    const svc = new CatalogService(repo);
    const res = await svc.list({ page: 1, pageSize: 10, sort: 'name_asc' } as CatalogQueryDto);
    expect(res.data).toHaveLength(3);
    expect(repo.list).toHaveBeenCalledTimes(2);
  });

  it('delegates detail, checkoutConfig, and reviews to repository', async () => {
    const repo = makeRepo();
    const svc = new CatalogService(repo);
    await expect(svc.detail('1')).resolves.toEqual({ id: '1', name: 'Vision' });
    await expect(svc.checkoutConfig()).resolves.toEqual({ minDepositAmount: 2_000_000 });
    await expect(svc.reviews('1')).resolves.toEqual([]);
  });

  it('handles warm-up failure in onModuleInit gracefully', async () => {
    const repo = makeRepo({ list: jest.fn().mockRejectedValue(new Error('db down')) });
    const svc = new CatalogService(repo);
    await expect(svc.onModuleInit()).resolves.toBeUndefined();
  });

  it('evicts failed promise from cache so next call retries', async () => {
    const repo = makeRepo({
      list: jest
        .fn()
        .mockRejectedValueOnce(new Error('transient'))
        .mockResolvedValueOnce({ data: [{ id: '1', name: 'Vision', category: 'SCOOTER', specs: sellableSpecs }], total: 1, page: 1, pageSize: 1000 }),
    });
    const svc = new CatalogService(repo);
    await expect(svc.list({ page: 1, pageSize: 20, sort: 'name_asc' } as CatalogQueryDto)).rejects.toThrow('transient');
    const recovered = await svc.list({ page: 1, pageSize: 20, sort: 'name_asc' } as CatalogQueryDto);
    expect(recovered.data).toHaveLength(1);
  });
});
