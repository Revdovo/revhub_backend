import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api ? describe : describe.skip;
suite('staff operations integration', () => {
  it('returns audit metadata without arbitrary snapshots and limits settings to admins', async () => {
    const admin = process.env.REVHUB_TEST_ADMIN_TOKEN;
    const seller = process.env.REVHUB_TEST_SELLER_TOKEN;
    if (!admin || !seller) return;
    await request(api!).get('/api/admin/settings').set('Authorization', `Bearer ${seller}`).expect(403);
    const audit = await request(api!).get('/api/admin/audit').set('Authorization', `Bearer ${admin}`).expect(200);
    for (const row of audit.body.data) expect(row).not.toHaveProperty('before_data');
  });
});
