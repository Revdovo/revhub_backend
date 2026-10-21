import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api && process.env.REVHUB_TEST_SELLER_TOKEN && process.env.REVHUB_TEST_OTHER_SELLER_TOKEN ? describe : describe.skip;
suite('staff authorization integration', () => {
  it('returns only leads assigned to the caller and does not expose admin operations', async () => {
    const [sellerA, sellerB] = await Promise.all([
      request(api!).get('/api/staff/leads').set('Authorization', `Bearer ${process.env.REVHUB_TEST_SELLER_TOKEN}`).expect(200),
      request(api!).get('/api/staff/leads').set('Authorization', `Bearer ${process.env.REVHUB_TEST_OTHER_SELLER_TOKEN}`).expect(200),
    ]);
    expect(sellerA.body.data.every((lead: { owner_seller_id: string }) => lead.owner_seller_id === process.env.REVHUB_TEST_SELLER_ID)).toBe(true);
    expect(sellerB.body.data.every((lead: { owner_seller_id: string }) => lead.owner_seller_id === process.env.REVHUB_TEST_OTHER_SELLER_ID)).toBe(true);
    await request(api!).get('/api/admin/settings').set('Authorization', `Bearer ${process.env.REVHUB_TEST_SELLER_TOKEN}`).expect(403);
  });
});
