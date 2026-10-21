import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api && process.env.REVHUB_TEST_SELLER_TOKEN && process.env.REVHUB_TEST_ORDER_ID ? describe : describe.skip;
suite('order transition integration', () => {
  it('allows only database-defined transitions and requires cancellation reason', async () => {
    const base = request(api!).patch(`/api/staff/orders/${process.env.REVHUB_TEST_ORDER_ID}/status`).set('Authorization', `Bearer ${process.env.REVHUB_TEST_SELLER_TOKEN}`);
    await base.send({ status: 'PAID' }).expect(400);
    await base.send({ status: 'CANCELLED' }).expect(400);
  });
});
