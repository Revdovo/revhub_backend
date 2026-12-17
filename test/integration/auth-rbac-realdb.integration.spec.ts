import { bearer, bootHarness, type Harness, type TestUser } from './support/harness';

describe('Authentication and RBAC against real Supabase', () => {
  let h: Harness;
  let customer: TestUser;
  let seller: TestUser;
  let admin: TestUser;

  beforeAll(async () => {
    h = await bootHarness();
    customer = await h.createUser('CUSTOMER');
    seller = await h.createUser('SELLER');
    admin = await h.createUser('ADMIN');
  });
  afterAll(async () => {
    await h.close();
  });

  it('IT-AUTH-01 signs in with valid credentials and returns a session', async () => {
    const res = await h.http.post('/api/auth/signin').send({ email: customer.email, password: customer.password });
    expect([200, 201]).toContain(res.status);
    expect(res.body.session.access_token).toEqual(expect.any(String));
    expect(res.body.user.role).toBe('CUSTOMER');
  });

  it('IT-AUTH-02 rejects a wrong password with 401', async () => {
    const res = await h.http.post('/api/auth/signin').send({ email: customer.email, password: 'Wrong-Password-1!' });
    expect(res.status).toBe(401);
  });

  it('IT-AUTH-03 returns the profile for GET /auth/me with a valid token', async () => {
    const res = await h.http.get('/api/auth/me').set(bearer(customer));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ id: customer.id, role: 'CUSTOMER', email: customer.email }));
  });

  it('IT-AUTH-04 rejects GET /auth/me without a token', async () => {
    const res = await h.http.get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('IT-AUTH-05 rejects a malformed bearer token', async () => {
    const res = await h.http.get('/api/auth/me').set({ Authorization: 'Bearer not.a.jwt' });
    expect(res.status).toBe(401);
  });

  it('IT-AUTH-06 forbids a customer from admin endpoints', async () => {
    const res = await h.http.get('/api/admin/settings').set(bearer(customer));
    expect(res.status).toBe(403);
  });

  it('IT-AUTH-07 lets a seller use staff endpoints but not admin endpoints', async () => {
    const staff = await h.http.get('/api/staff/holds').set(bearer(seller));
    expect(staff.status).toBe(200);
    const adminOnly = await h.http.get('/api/admin/settings').set(bearer(seller));
    expect(adminOnly.status).toBe(403);
  });

  it('IT-AUTH-08 lets an admin read settings and orders', async () => {
    const settings = await h.http.get('/api/admin/settings').set(bearer(admin));
    expect(settings.status).toBe(200);
    const orders = await h.http.get('/api/admin/orders').set(bearer(admin));
    expect(orders.status).toBe(200);
  });
});
