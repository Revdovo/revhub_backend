import { NotFoundException } from '@nestjs/common';
import { CustomerService } from '../../../src/customer/customer.service';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

describe('CustomerService', () => {
  const principal = { userId: 'cust-1', role: 'CUSTOMER' as const };

  const makeChain = (result: unknown) => {
    const chain: Record<string, unknown> = {
      select: jest.fn(() => chain),
      update: jest.fn(() => chain),
      upsert: jest.fn(() => chain),
      delete: jest.fn(() => chain),
      eq: jest.fn(() => chain),
      is: jest.fn(() => chain),
      order: jest.fn(() => chain),
      range: jest.fn().mockResolvedValue(result),
      maybeSingle: jest.fn().mockResolvedValue(result),
      single: jest.fn().mockResolvedValue(result),
      then: (resolve: (v: unknown) => void) => Promise.resolve(result).then(resolve),
    };
    return chain;
  };

  it('returns profile for authenticated customer and throws NotFoundException if missing', async () => {
    const chain = makeChain({ data: { id: 'cust-1', full_name: 'Minh' }, error: null });
    const svc = new CustomerService({ client: { from: jest.fn(() => chain) } } as unknown as SupabaseService);
    await expect(svc.profile(principal)).resolves.toEqual({ id: 'cust-1', full_name: 'Minh' });

    const missingChain = makeChain({ data: null, error: null });
    const svc2 = new CustomerService({ client: { from: jest.fn(() => missingChain) } } as unknown as SupabaseService);
    await expect(svc2.profile(principal)).rejects.toThrow(NotFoundException);
  });

  it('trims fullName and phone on updateProfile', async () => {
    const chain = makeChain({ data: { id: 'cust-1', full_name: 'An', phone: '0901' }, error: null });
    const svc = new CustomerService({ client: { from: jest.fn(() => chain) } } as unknown as SupabaseService);
    const res = await svc.updateProfile({ fullName: '  An  ', phone: ' 0901 ' }, principal);
    expect(chain.update).toHaveBeenCalledWith({ full_name: 'An', phone: '0901' });
    expect(res.full_name).toBe('An');
  });

  it('lists and deletes cart items', async () => {
    const chain = makeChain({ data: [{ product_model_id: 'm1', variant_id: 'v1' }], error: null });
    const svc = new CustomerService({ client: { from: jest.fn(() => chain) } } as unknown as SupabaseService);
    await expect(svc.cart(principal)).resolves.toHaveLength(1);
    await expect(svc.deleteCart('m1', principal)).resolves.toEqual({ removed: true });
  });

  it('throws NotFoundException on putCart when variant does not match modelId', async () => {
    const chain = makeChain({ data: null, error: null });
    const svc = new CustomerService({ client: { from: jest.fn(() => chain) } } as unknown as SupabaseService);
    await expect(svc.putCart('m1', 'v-bad', principal)).rejects.toThrow(NotFoundException);
  });

  it('upserts cart item when variant matches modelId', async () => {
    const variantChain = makeChain({ data: { id: 'v1', product_model_id: 'm1' }, error: null });
    const upsertChain = makeChain({ data: { product_model_id: 'm1', variant_id: 'v1' }, error: null });
    const from = jest.fn().mockReturnValueOnce(variantChain).mockReturnValueOnce(upsertChain);
    const svc = new CustomerService({ client: { from } } as unknown as SupabaseService);
    await expect(svc.putCart('m1', 'v1', principal)).resolves.toEqual({ product_model_id: 'm1', variant_id: 'v1' });
  });

  it('lists, saves, and deletes favorite product models', async () => {
    const listChain = makeChain({ data: [{ product_model_id: 'm1' }], error: null });
    const svc = new CustomerService({ client: { from: jest.fn(() => listChain) } } as unknown as SupabaseService);
    await expect(svc.favorites(principal)).resolves.toEqual(['m1']);
    await expect(svc.deleteFavorite('m1', principal)).resolves.toEqual({ productModelId: 'm1', saved: false });

    const missingProd = makeChain({ data: null, error: null });
    const svcMissing = new CustomerService({ client: { from: jest.fn(() => missingProd) } } as unknown as SupabaseService);
    await expect(svcMissing.putFavorite('m-missing', principal)).rejects.toThrow(NotFoundException);
  });

  it('fetches paginated customer orders and single order detail', async () => {
    const ordersChain = makeChain({ data: [], error: null, count: 0 });
    const svc = new CustomerService({ client: { from: jest.fn(() => ordersChain) } } as unknown as SupabaseService);
    await expect(svc.orders(principal, 1, 20)).resolves.toEqual({ data: [], page: 1, pageSize: 20, total: 0 });

    const missingOrder = makeChain({ data: null, error: null });
    const svc2 = new CustomerService({ client: { from: jest.fn(() => missingOrder) } } as unknown as SupabaseService);
    await expect(svc2.order('ord-404', principal)).rejects.toThrow(NotFoundException);
  });

  it('validates review submission requires completed order matching product and inserts review', async () => {
    const modelChain = makeChain({ data: { id: 'm1' }, error: null });
    const pendingOrderChain = makeChain({ data: { id: 'o1', status: 'DEPOSITED', order_items: [{ product_id: 'm1' }] }, error: null });
    const fromFail = jest.fn().mockReturnValueOnce(modelChain).mockReturnValueOnce(pendingOrderChain);
    const svcFail = new CustomerService({ client: { from: fromFail } } as unknown as SupabaseService);
    await expect(svcFail.createReview({ productModelId: 'm1', orderId: 'o1', rating: 5, comment: 'Tốt' }, principal)).rejects.toThrow();

    const completedOrderChain = makeChain({ data: { id: 'o1', status: 'COMPLETED', order_items: [{ product_id: 'm1' }] }, error: null });
    const noDupChain = makeChain({ data: null, error: null });
    const insertChain = makeChain({ data: { id: 'rev-1', product_model_id: 'm1', rating_fuel: 5, rating_comfort: 5 }, error: null });
    insertChain.insert = jest.fn(() => insertChain);
    const fromOk = jest
      .fn()
      .mockReturnValueOnce(modelChain)
      .mockReturnValueOnce(completedOrderChain)
      .mockReturnValueOnce(noDupChain)
      .mockReturnValueOnce(insertChain);
    const svcOk = new CustomerService({ client: { from: fromOk } } as unknown as SupabaseService);
    const review = await svcOk.createReview({ productModelId: 'm1', orderId: 'o1', rating: 5, comment: 'Rất tốt' }, principal);
    expect(review.id).toBe('rev-1');
  });
});
