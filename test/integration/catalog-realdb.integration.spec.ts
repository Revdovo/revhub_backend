import { bootHarness, type Harness } from './support/harness';

describe('Catalog API against real Supabase', () => {
  let h: Harness;
  let firstModel: { id: string; name: string; category: string; brand: string; base_price: number };

  beforeAll(async () => {
    h = await bootHarness();
  });
  afterAll(async () => {
    await h.close();
  });

  it('IT-CAT-01 lists active models with pagination metadata', async () => {
    const res = await h.http.get('/api/catalog/models?pageSize=5');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data.length).toBeLessThanOrEqual(5);
    firstModel = res.body.data[0];
    expect(firstModel).toEqual(expect.objectContaining({ id: expect.any(String), name: expect.any(String) }));
  });

  it('IT-CAT-02 filters models by category', async () => {
    const res = await h.http.get('/api/catalog/models?category=MANUAL&pageSize=20');
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    for (const model of res.body.data) expect(model.category).toBe('MANUAL');
  });

  it('IT-CAT-03 filters models by brand', async () => {
    const res = await h.http.get(`/api/catalog/models?brand=${encodeURIComponent(firstModel.brand)}&pageSize=20`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    for (const model of res.body.data) expect(model.brand).toBe(firstModel.brand);
  });

  it('IT-CAT-04 sorts models by ascending price', async () => {
    const res = await h.http.get('/api/catalog/models?sort=price_asc&pageSize=20');
    expect(res.status).toBe(200);
    const prices: number[] = res.body.data.map((model: { base_price: number }) => Number(model.base_price));
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('IT-CAT-05 rejects an unsupported category value', async () => {
    const res = await h.http.get('/api/catalog/models?category=SPACESHIP');
    expect(res.status).toBe(400);
  });

  it('IT-CAT-06 returns model detail, reviews and checkout configuration', async () => {
    const detail = await h.http.get(`/api/catalog/models/${firstModel.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.id).toBe(firstModel.id);
    expect(detail.body.specs).toBeDefined();
    const reviews = await h.http.get(`/api/catalog/models/${firstModel.id}/reviews`);
    expect(reviews.status).toBe(200);
    const config = await h.http.get('/api/catalog/models/checkout-config');
    expect(config.status).toBe(200);
    expect(config.body.depositAmount).toBeGreaterThan(0);
  });

  it('IT-CAT-07 returns 404 for an unknown model id', async () => {
    const res = await h.http.get('/api/catalog/models/00000000-0000-4000-8000-000000000000');
    expect(res.status).toBe(404);
  });

  it('IT-CAT-08 returns 400 for a malformed model id', async () => {
    const res = await h.http.get('/api/catalog/models/not-a-uuid');
    expect(res.status).toBe(400);
  });
});
