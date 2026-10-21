import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api ? describe : describe.skip;
suite('catalog integration', () => {
  it('lists public active models with bounded pagination', async () => {
    const result = await request(api!).get('/api/catalog/models?page=1&pageSize=1').expect(200);
    expect(result.body).toMatchObject({ page: 1, pageSize: 1 });
    expect(Array.isArray(result.body.data)).toBe(true);
    await request(api!).get('/api/catalog/models?pageSize=101').expect(400);
  });
  it('does not accept malformed model identifiers', async () => {
    await request(api!).get('/api/catalog/models/not-a-uuid').expect(400);
  });
});
