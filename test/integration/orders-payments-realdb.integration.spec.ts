import { randomUUID } from 'node:crypto';
import { bearer, bootHarness, type Harness, type TestUser } from './support/harness';

describe('Checkout and orders against real Supabase', () => {
  let h: Harness;
  let customer: TestUser;
  let other: TestUser;
  let admin: TestUser;
  let orderId: string | undefined;
  const idempotencyKey = `it-${randomUUID()}`;
  let variantId: string | undefined;

  const payload = (variant: string) => ({
    variantId: variant,
    fullName: 'Khach Kiem Thu',
    phone: '0900000002',
    identityNumber: '079000000001',
    province: 'TP. Hồ Chí Minh',
    deliveryMethod: 'STORE',
    paperworkPackage: 'SELF',
  });

  beforeAll(async () => {
    h = await bootHarness();
    customer = await h.createUser('CUSTOMER');
    other = await h.createUser('CUSTOMER');
    admin = await h.createUser('ADMIN');
  });
  afterAll(async () => {
    if (orderId) {
      await h.db.rpc('cancel_pending_checkout', { p_order_id: orderId, p_buyer_id: customer.id });
    }
    await h.close();
  });

  it('IT-ORD-01 rejects checkout with an invalid body', async () => {
    const res = await h.http.post('/api/customer/orders').set(bearer(customer)).set('Idempotency-Key', idempotencyKey).send({ variantId: 'x' });
    expect(res.status).toBe(400);
  });

  it('IT-ORD-02 rejects checkout without an Idempotency-Key', async () => {
    const res = await h.http.post('/api/customer/orders').set(bearer(customer)).send(payload('00000000-0000-4000-8000-000000000000'));
    expect(res.status).toBe(400);
  });

  it('IT-ORD-03 creates a PENDING order with a payment URL for a sellable variant', async () => {
    const stock = await h.http.get('/api/inventory?status=AVAILABLE&pageSize=100').set(bearer(admin));
    const candidates: string[] = [...new Set<string>(stock.body.data.map((item: { product_variants: { id: string } }) => item.product_variants.id))];
    let created: { status: number; body: Record<string, unknown> } | undefined;
    for (const candidate of candidates.slice(0, 25)) {
      const res = await h.http.post('/api/customer/orders').set(bearer(customer)).set('Idempotency-Key', idempotencyKey).send(payload(candidate));
      if (res.status === 200 || res.status === 201) {
        created = res;
        variantId = candidate;
        break;
      }
    }
    expect(created).toBeDefined();
    orderId = created?.body.id as string;
    expect(orderId).toEqual(expect.any(String));
    expect(created?.body.status).toBe('PENDING');
    expect(created?.body.paymentUrl).toEqual(expect.any(String));
  });

  it('IT-ORD-04 returns the same order when the Idempotency-Key is reused', async () => {
    const res = await h.http.post('/api/customer/orders').set(bearer(customer)).set('Idempotency-Key', idempotencyKey).send(payload(variantId as string));
    expect([200, 201]).toContain(res.status);
    expect(res.body.id).toBe(orderId);
  });

  it('IT-ORD-05 lists the order and returns its detail for the owner', async () => {
    const list = await h.http.get('/api/customer/orders').set(bearer(customer));
    expect(list.status).toBe(200);
    expect(list.body.data.map((order: { id: string }) => order.id)).toContain(orderId);
    const detail = await h.http.get(`/api/customer/orders/${orderId}`).set(bearer(customer));
    expect(detail.status).toBe(200);
    expect(detail.body.status).toBe('PENDING');
  });

  it('IT-ORD-06 creates a payment session for the pending order', async () => {
    const res = await h.http.post(`/api/payments/orders/${orderId}/session`).set(bearer(customer));
    expect([200, 201]).toContain(res.status);
    expect(res.body.url ?? res.body.sessionId).toBeDefined();
  });

  it('IT-ORD-07 hides the order from other customers and blocks manual payment transitions', async () => {
    const foreign = await h.http.get(`/api/customer/orders/${orderId}`).set(bearer(other));
    expect(foreign.status).toBe(404);
    const transition = await h.http.patch(`/api/staff/orders/${orderId}/status`).set(bearer(admin)).send({ status: 'DEPOSITED' });
    expect(transition.status).toBe(400);
  });

  it('IT-ORD-08 cancels the pending order and releases the vehicle', async () => {
    const res = await h.http.patch(`/api/customer/orders/${orderId}/payment/cancel`).set(bearer(customer));
    expect(res.status).toBe(200);
    const detail = await h.http.get(`/api/customer/orders/${orderId}`).set(bearer(customer));
    expect(detail.body.status).toBe('CANCELLED');
    orderId = undefined;
  });
});
