import { bearer, bootHarness, type Harness, type TestUser } from './support/harness';

describe('Inventory and vehicle holds against real Supabase', () => {
  let h: Harness;
  let seller: TestUser;
  let admin: TestUser;
  let customer: TestUser;
  let vehicle: { id: string; vin: string };
  let holdId: string | undefined;

  beforeAll(async () => {
    h = await bootHarness();
    seller = await h.createUser('SELLER');
    admin = await h.createUser('ADMIN');
    customer = await h.createUser('CUSTOMER');
  });
  afterAll(async () => {
    if (holdId) await h.db.rpc('release_hold', { p_hold_id: holdId });
    await h.close();
  });

  it('IT-INV-01 lists inventory for a seller', async () => {
    const res = await h.http.get('/api/inventory?pageSize=10').set(bearer(seller));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it('IT-INV-02 filters inventory by AVAILABLE status', async () => {
    const res = await h.http.get('/api/inventory?status=AVAILABLE&pageSize=100').set(bearer(seller));
    expect(res.status).toBe(200);
    for (const item of res.body.data) expect(item.status).toBe('AVAILABLE');
    const free = res.body.data.find((item: { vehicle_holds?: unknown[] }) => (item.vehicle_holds ?? []).length === 0);
    expect(free).toBeDefined();
    vehicle = { id: free.id, vin: free.vin };
  });

  it('IT-INV-03 finds a vehicle by VIN', async () => {
    const res = await h.http.get(`/api/inventory/vin/${vehicle.vin}`).set(bearer(seller));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain(vehicle.vin);
  });

  it('IT-INV-04 returns 404 for an unknown VIN', async () => {
    const res = await h.http.get('/api/inventory/vin/RVHUNKNOWN0000000').set(bearer(seller));
    expect(res.status).toBe(404);
  });

  it('IT-INV-05 forbids customers from inventory', async () => {
    const res = await h.http.get('/api/inventory').set(bearer(customer));
    expect(res.status).toBe(403);
  });

  it('IT-INV-06 creates a hold on an available vehicle', async () => {
    const res = await h.http
      .post(`/api/staff/vehicles/${vehicle.id}/holds`)
      .set(bearer(seller))
      .send({ customerName: 'Khach Kiem Thu', customerPhone: '0900000001', durationHours: 24, reason: 'integration test' });
    expect([200, 201]).toContain(res.status);
    holdId = res.body.id;
    expect(holdId).toEqual(expect.any(String));
    expect(res.body.status).toBe('ACTIVE');
  });

  it('IT-INV-07 reads the hold, lists it and lets an admin extend it', async () => {
    const byId = await h.http.get(`/api/staff/holds/${holdId}`).set(bearer(seller));
    expect(byId.status).toBe(200);
    expect(byId.body.id).toBe(holdId);
    const list = await h.http.get('/api/staff/holds').set(bearer(seller));
    expect(list.body.data.map((hold: { id: string }) => hold.id)).toContain(holdId);
    const extended = await h.http.patch(`/api/staff/holds/${holdId}/extend`).set(bearer(admin)).send({ additionalHours: 24 });
    expect(extended.status).toBe(200);
    const sellerExtend = await h.http.patch(`/api/staff/holds/${holdId}/extend`).set(bearer(seller)).send({ additionalHours: 24 });
    expect(sellerExtend.status).toBe(403);
  });

  it('IT-INV-08 releases the hold and frees the vehicle', async () => {
    const res = await h.http.delete(`/api/staff/holds/${holdId}`).set(bearer(seller));
    expect(res.status).toBe(200);
    holdId = undefined;
    const { data } = await h.db.from('individual_vehicles').select('status').eq('id', vehicle.id).single();
    expect(data?.status).toBe('AVAILABLE');
  });
});
