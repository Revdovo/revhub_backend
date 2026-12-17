import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CustomerService } from '../../../src/customer/customer.service';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

describe('CustomerService error propagation and defaults', () => {
  const principal = { userId: 'cust-1', role: 'CUSTOMER' as const };
  const boom = { message: 'db down', code: 'XX000' };

  const makeChain = (result: unknown) => {
    const chain: Record<string, unknown> = {};
    for (const key of ['select', 'update', 'upsert', 'delete', 'eq', 'is', 'order']) chain[key] = jest.fn(() => chain);
    chain.range = jest.fn().mockResolvedValue(result);
    chain.maybeSingle = jest.fn().mockResolvedValue(result);
    chain.single = jest.fn().mockResolvedValue(result);
    chain.then = (resolve: (v: unknown) => void) => Promise.resolve(result).then(resolve);
    return chain;
  };
  const makeSvc = (result: unknown) => new CustomerService({ client: { from: jest.fn(() => makeChain(result)) } } as unknown as SupabaseService);

  it.each([
    ['profile', (s: CustomerService) => s.profile(principal)],
    ['updateProfile', (s: CustomerService) => s.updateProfile({ fullName: 'A' }, principal)],
    ['cart', (s: CustomerService) => s.cart(principal)],
    ['putCart', (s: CustomerService) => s.putCart('m', 'v', principal)],
    ['deleteCart', (s: CustomerService) => s.deleteCart('m', principal)],
    ['favorites', (s: CustomerService) => s.favorites(principal)],
    ['putFavorite', (s: CustomerService) => s.putFavorite('m', principal)],
    ['deleteFavorite', (s: CustomerService) => s.deleteFavorite('m', principal)],
    ['orders', (s: CustomerService) => s.orders(principal)],
    ['order', (s: CustomerService) => s.order('o', principal)],
    ['createReview', (s: CustomerService) => s.createReview({ productModelId: 'm', orderId: 'o', rating: 5, comment: 'ok' } as never, principal)],
  ])('propagates database errors from %s', async (_name, call) => {
    await expect(call(makeSvc({ data: null, error: boom, count: null }))).rejects.toMatchObject({ message: 'db down' });
  });

  it('updates only provided profile fields', async () => {
    const chain = makeChain({ data: { id: 'cust-1' }, error: null });
    const svc = new CustomerService({ client: { from: jest.fn(() => chain) } } as unknown as SupabaseService);
    await svc.updateProfile({ phone: ' 0902 ' }, principal);
    expect(chain.update).toHaveBeenCalledWith({ phone: '0902' });
    await svc.updateProfile({}, principal);
    expect(chain.update).toHaveBeenLastCalledWith({});
  });

  it('returns empty defaults when queries return null data', async () => {
    const svc = makeSvc({ data: null, error: null, count: null });
    await expect(svc.cart(principal)).resolves.toEqual([]);
    await expect(svc.favorites(principal)).resolves.toEqual([]);
    await expect(svc.orders(principal, 2, 5)).resolves.toEqual({ data: [], page: 2, pageSize: 5, total: 0 });
  });

  it('throws NotFoundException for missing product favorites and missing orders', async () => {
    const svc = makeSvc({ data: null, error: null });
    await expect(svc.putFavorite('m', principal)).rejects.toThrow(NotFoundException);
    await expect(svc.order('o', principal)).rejects.toThrow(NotFoundException);
    await expect(svc.createReview({ productModelId: 'm', orderId: 'o' } as never, principal)).rejects.toThrow(NotFoundException);
  });

  it('requires an order id for reviews', async () => {
    const svc = makeSvc({ data: { id: 'm' }, error: null });
    await expect(svc.createReview({ productModelId: 'm' } as never, principal)).rejects.toThrow(BadRequestException);
  });

  it('saves a favorite for an active product', async () => {
    const svc = makeSvc({ data: { id: 'm' }, error: null });
    await expect(svc.putFavorite('m', principal)).resolves.toEqual({ productModelId: 'm', saved: true });
  });
});
