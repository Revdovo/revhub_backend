import { randomUUID } from 'node:crypto';
import { bearer, bootHarness, type Harness, type TestUser } from './support/harness';

describe('Chatbot API against real Supabase', () => {
  let h: Harness;
  let customer: TestUser;
  let seller: TestUser;
  let admin: TestUser;
  let sessionId: string;

  beforeAll(async () => {
    h = await bootHarness();
    customer = await h.createUser('CUSTOMER');
    seller = await h.createUser('SELLER');
    admin = await h.createUser('ADMIN');
  });
  afterAll(async () => {
    await h.close();
  });

  it('IT-BOT-01 exposes public chatbot status', async () => {
    const res = await h.http.get('/api/chatbot/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ enabled: expect.any(Boolean), configured: expect.any(Boolean) }));
  });

  it('IT-BOT-02 rejects session creation without authentication', async () => {
    const res = await h.http.post('/api/chatbot/sessions');
    expect(res.status).toBe(401);
  });

  it('IT-BOT-03 forbids staff accounts from customer chat sessions', async () => {
    const res = await h.http.post('/api/chatbot/sessions').set(bearer(seller));
    expect(res.status).toBe(403);
  });

  it('IT-BOT-04 creates a chat session for a customer', async () => {
    const res = await h.http.post('/api/chatbot/sessions').set(bearer(customer));
    expect([200, 201]).toContain(res.status);
    sessionId = res.body.id ?? res.body.sessionId;
    expect(sessionId).toEqual(expect.any(String));
  });

  it('IT-BOT-05 requires a valid Idempotency-Key for messages', async () => {
    const res = await h.http.post('/api/chatbot/messages').set(bearer(customer)).send({ sessionId, message: 'Xin chào' });
    expect(res.status).toBe(400);
  });

  it('IT-BOT-06 answers a customer message with the deterministic mock provider', async () => {
    const res = await h.http
      .post('/api/chatbot/messages')
      .set(bearer(customer))
      .set('Idempotency-Key', randomUUID())
      .send({ sessionId, message: 'Tôi cao 1m65, muốn tìm xe tay ga dưới 40 triệu' });
    expect([200, 201]).toContain(res.status);
    expect(JSON.stringify(res.body).length).toBeGreaterThan(10);
  });

  it('IT-BOT-07 persists the conversation so it can be polled and listed', async () => {
    const poll = await h.http.get(`/api/chatbot/messages?sessionId=${sessionId}`).set(bearer(customer));
    expect(poll.status).toBe(200);
    expect(JSON.stringify(poll.body)).toContain('1m65');
    const history = await h.http.get('/api/chatbot/conversations').set(bearer(customer));
    expect(history.status).toBe(200);
  });

  it('IT-BOT-08 protects admin chatbot settings and validates test-ride consent', async () => {
    const denied = await h.http.get('/api/admin/chatbot/settings').set(bearer(customer));
    expect(denied.status).toBe(403);
    const allowed = await h.http.get('/api/admin/chatbot/settings').set(bearer(admin));
    expect(allowed.status).toBe(200);
    const noConsent = await h.http
      .post('/api/chatbot/test-ride-requests')
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'Khach Kiem Thu', phone: '0900000003', preferredTimeWindow: 'Cuoi tuan', consent: false });
    expect(noConsent.status).toBe(400);
  });
});
