import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api ? describe : describe.skip;
suite('auth integration against local API/Supabase', () => {
  it('keeps public health available while protected routes deny missing credentials', async () => {
    await request(api!).get('/health/live').expect(200);
    await request(api!).get('/api/auth/me').expect(401);
  });
  it('uses the seeded database profile role and blocks customer staff access', async () => {
    const token = process.env.REVHUB_TEST_CUSTOMER_TOKEN;
    if (!token) return;
    const me = await request(api!).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(me.body.role).toBe('CUSTOMER');
    await request(api!).get('/api/inventory').set('Authorization', `Bearer ${token}`).expect(403);
  });
});
