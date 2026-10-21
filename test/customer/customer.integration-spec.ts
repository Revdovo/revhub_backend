import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api && process.env.REVHUB_TEST_CUSTOMER_A_TOKEN && process.env.REVHUB_TEST_ORDER_B_ID ? describe : describe.skip;
suite('customer ownership integration', () => {
  it('does not let Customer A read Customer B order data', async () => {
    await request(api!).get(`/api/customer/orders/${process.env.REVHUB_TEST_ORDER_B_ID}`)
      .set('Authorization', `Bearer ${process.env.REVHUB_TEST_CUSTOMER_A_TOKEN}`).expect(404);
  });
  it('rejects client-supplied review ownership', async () => {
    await request(api!).post('/api/customer/reviews')
      .set('Authorization', `Bearer ${process.env.REVHUB_TEST_CUSTOMER_A_TOKEN}`)
      .send({ productModelId: '00000000-0000-4000-8000-000000000000', rating: 4, userId: '00000000-0000-4000-8000-000000000001' })
      .expect(400);
  });
});
