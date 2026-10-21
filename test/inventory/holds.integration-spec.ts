import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api && process.env.REVHUB_TEST_SELLER_TOKEN && process.env.REVHUB_TEST_VEHICLE_ID ? describe : describe.skip;
suite('hold integration', () => {
  it('allows only one concurrent hold for a vehicle and then releases it', async () => {
    const hold = () => request(api!).post(`/api/staff/vehicles/${process.env.REVHUB_TEST_VEHICLE_ID}/holds`).set('Authorization', `Bearer ${process.env.REVHUB_TEST_SELLER_TOKEN}`).send({ reason: 'integration concurrency' });
    const results = await Promise.all([hold(), hold()]);
    expect(results.filter(result => result.status === 201)).toHaveLength(1);
    expect(results.filter(result => result.status === 409)).toHaveLength(1);
    await request(api!).delete(`/api/staff/holds/${results.find(result => result.status === 201)!.body.id}`).set('Authorization', `Bearer ${process.env.REVHUB_TEST_SELLER_TOKEN}`).expect(200);
  });
});
