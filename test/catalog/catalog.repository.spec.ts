import { CatalogRepository } from '../../src/catalog/catalog.repository';

describe('CatalogRepository.list', () => {
  it('keeps a vehicle variant with available stock and a known color', async () => {
    const model = {
      id: 'model-1',
      name: 'Honda Vision',
      category: 'SCOOTER',
      specs: {},
      images: [{ source_url: 'https://example.test/vision.png', storage_path: null }],
      variants: [{
        id: 'variant-1',
        color: 'Đỏ',
        deleted_at: null,
        individual_vehicles: [{ id: 'vehicle-1', status: 'AVAILABLE', deleted_at: null }],
      }],
    };
    const query: any = {
      select: jest.fn(() => query),
      eq: jest.fn(() => query),
      is: jest.fn(() => query),
      order: jest.fn(() => query),
      range: jest.fn(() => query),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [model], error: null, count: 1 }).then(resolve),
    };
    const repository = new CatalogRepository({ client: { from: jest.fn(() => query) } } as never);

    const result = await repository.list({ page: 1, pageSize: 20, sort: 'name_asc' });

    expect(result.data).toHaveLength(1);
    expect(result.data[0].variants).toEqual([{ id: 'variant-1', color: 'Đỏ', available: 1 }]);
    expect(result.total).toBe(1);
  });
});
