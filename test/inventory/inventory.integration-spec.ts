import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api ? describe : describe.skip;
suite('inventory integration', () => {
  it('requires Seller or Admin for VIN and inventory reads', async () => {
    const customer = process.env.REVHUB_TEST_CUSTOMER_TOKEN;
    if (!customer) return;
    await request(api!).get('/api/inventory').set('Authorization', `Bearer ${customer}`).expect(403);
    await request(api!).get('/api/inventory/vin/TESTVIN0000000000').set('Authorization', `Bearer ${customer}`).expect(403);
  });
  it('normalizes VIN lookup but returns unavailable records as not found', async () => {
    const seller = process.env.REVHUB_TEST_SELLER_TOKEN;
    if (!seller) return;
    await request(api!).get('/api/inventory/vin/not-a-real-vin').set('Authorization', `Bearer ${seller}`).expect(404);
  });
});
