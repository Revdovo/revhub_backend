import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api ? describe : describe.skip;
suite('local API smoke', () => {
  it('serves health, schema and public catalog and protects auth-me', async () => {
    await request(api!).get('/health/live').expect(200);
    const schema = await request(api!).get('/openapi.json').expect(200);
    expect(schema.body.paths['/api/auth/me'].get.security).toBeDefined();
    await request(api!).get('/api/catalog/models').expect(200);
    await request(api!).get('/api/auth/me').expect(401);
  });
});
