import request from 'supertest';
const api = process.env.REVHUB_API_URL;
const suite = api && process.env.REVHUB_TEST_CUSTOMER_TOKEN && process.env.REVHUB_TEST_VARIANT_ID ? describe : describe.skip;
suite('checkout integration', () => {
  it('returns the same order for concurrent duplicate idempotency keys', async () => {
    const key = process.env.REVHUB_TEST_CHECKOUT_KEY ?? `integration-${Date.now()}`;
    const variantId = process.env.REVHUB_TEST_VARIANT_ID;
    expect(typeof variantId).toBe('string');
    expect(variantId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    const create = () => request(api!).post('/api/customer/orders').set('Authorization', `Bearer ${process.env.REVHUB_TEST_CUSTOMER_TOKEN}`).set('Idempotency-Key', key).send({ variantId });
    const results = await Promise.all([create(), create()]);
    expect(results.map(result => ({ status: result.status, code: result.body.code, fields: Object.keys(result.body.fieldErrors ?? {}) }))).toEqual([{ status: 201, code: undefined, fields: [] }, { status: 201, code: undefined, fields: [] }]);
    expect(results[0].body.id).toBe(results[1].body.id);
    await request(api!).patch(`/api/staff/orders/${results[0].body.id}/status`).set('Authorization', `Bearer ${process.env.REVHUB_TEST_ADMIN_TOKEN}`).send({ status: 'CANCELLED', reason: 'Local integration cleanup' }).expect(200);
  });
  it('requires an idempotency key and rejects client totals or buyer IDs', async () => {
    await request(api!).post('/api/customer/orders').set('Authorization', `Bearer ${process.env.REVHUB_TEST_CUSTOMER_TOKEN}`).send({ variantId: process.env.REVHUB_TEST_VARIANT_ID }).expect(400);
    await request(api!).post('/api/customer/orders').set('Authorization', `Bearer ${process.env.REVHUB_TEST_CUSTOMER_TOKEN}`).set('Idempotency-Key', `bad-${Date.now()}-key`).send({ variantId: process.env.REVHUB_TEST_VARIANT_ID, total_amount: 1, buyer_id: '00000000-0000-4000-8000-000000000001' }).expect(400);
  });
});
