import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { CustomerService } from '../../../src/customer/customer.service';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

describe('CustomerService', () => {
  const principal = { userId: 'cust-1', role: 'CUSTOMER' as const };

  const makeChain = (result: unknown) => {
    const chain: Record<string, jest.Mock> = {};
    const self = () => chain;
    for (const method of ['select', 'update', 'upsert', 'delete', 'insert', 'eq', 'is', 'order', 'range']) {
      chain[method] = jest.fn(self);
    }
    chain.maybeSingle = jest.fn().mockResolvedValue(result);
    chain.single = jest.fn().mockResolvedValue(result);
    chain.then = jest.fn((resolve: (val: unknown) => void) => Promise.resolve(result).then(resolve));
    return chain;
  };

  it('retrieves and updates customer profile', async () => {
    // Arrange
    const profileChain = makeChain({ data: { id: 'cust-1', full_name: 'Minh' }, error: null });
    const supabase = {
      client: { from: jest.fn().mockReturnValue(profileChain) },
      publicStorageUrl: jest.fn(),
    } as unknown as SupabaseService;
    const service = new CustomerService(supabase);

    // Act
    const profile = await service.profile(principal);
    const updated = await service.updateProfile({ fullName: ' Minh Tran ', phone: ' 0909 ' }, principal);

    // Assert
    expect(profile).toEqual({ id: 'cust-1', full_name: 'Minh' });
    expect(updated).toEqual({ id: 'cust-1', full_name: 'Minh' });
  });

  it('throws NotFoundException when profile or cart variant is missing', async () => {
    // Arrange
    const missingChain = makeChain({ data: null, error: null });
    const supabase = { client: { from: jest.fn().mockReturnValue(missingChain) } } as unknown as SupabaseService;
    const service = new CustomerService(supabase);

    // Act & Assert
    await expect(service.profile(principal)).rejects.toThrow(NotFoundException);
    await expect(service.putCart('m-1', 'v-missing', principal)).rejects.toThrow(NotFoundException);
    await expect(service.putFavorite('m-missing', principal)).rejects.toThrow(NotFoundException);
    await expect(service.order('ord-missing', principal)).rejects.toThrow(NotFoundException);
  });

  it('manages cart and favorites CRUD operations', async () => {
    // Arrange
    const fromMock = jest.fn((table: string) => {
      if (table === 'product_variants') return makeChain({ data: { id: 'v-1', product_model_id: 'm-1' }, error: null });
      if (table === 'customer_cart_items') return makeChain({ data: [{ product_model_id: 'm-1', variant_id: 'v-1' }], error: null });
      if (table === 'product_models') return makeChain({ data: { id: 'm-1' }, error: null });
      if (table === 'customer_favorites') return makeChain({ data: [{ product_model_id: 'm-1' }], error: null });
      return makeChain({ data: null, error: null });
    });
    const supabase = { client: { from: fromMock } } as unknown as SupabaseService;
    const service = new CustomerService(supabase);

    // Act
    const cartItems = await service.cart(principal);
    const removed = await service.deleteCart('m-1', principal);
    const favs = await service.favorites(principal);
    const saved = await service.putFavorite('m-1', principal);
    const unsaved = await service.deleteFavorite('m-1', principal);

    // Assert
    expect(cartItems).toHaveLength(1);
    expect(removed).toEqual({ removed: true });
    expect(favs).toEqual(['m-1']);
    expect(saved).toEqual({ productModelId: 'm-1', saved: true });
    expect(unsaved).toEqual({ productModelId: 'm-1', saved: false });
  });

  it('enforces verified COMPLETED order and single-review uniqueness on createReview', async () => {
    // Arrange: model exists, order is PENDING
    let orderResult: unknown = { data: { id: 'ord-1', status: 'PENDING', order_items: [{ product_id: 'm-1' }] }, error: null };
    let existingReviewResult: unknown = { data: null, error: null };
    const insertReviewResult = { data: { id: 'rev-1', product_model_id: 'm-1', rating_fuel: 5, rating_comfort: 5 }, error: null };

    const fromMock = jest.fn((table: string) => {
      if (table === 'product_models') return makeChain({ data: { id: 'm-1' }, error: null });
      if (table === 'orders') return makeChain(orderResult);
      if (table === 'reviews') {
        const c = makeChain(existingReviewResult);
        c.single = jest.fn().mockResolvedValue(insertReviewResult);
        return c;
      }
      return makeChain({ data: null, error: null });
    });
    const supabase = { client: { from: fromMock } } as unknown as SupabaseService;
    const service = new CustomerService(supabase);

    // Act & Assert: missing orderId
    await expect(service.createReview({ productModelId: 'm-1', rating: 5 }, principal)).rejects.toThrow(BadRequestException);

    // Non-completed order rejected
    await expect(
      service.createReview({ productModelId: 'm-1', orderId: 'ord-1', rating: 5 }, principal),
    ).rejects.toThrow(BadRequestException);

    // Completed order with wrong product rejected
    orderResult = { data: { id: 'ord-1', status: 'COMPLETED', order_items: [{ product_id: 'm-other' }] }, error: null };
    await expect(
      service.createReview({ productModelId: 'm-1', orderId: 'ord-1', rating: 5 }, principal),
    ).rejects.toThrow(BadRequestException);

    // Duplicate review rejected
    orderResult = { data: { id: 'ord-1', status: 'COMPLETED', order_items: [{ product_id: 'm-1' }] }, error: null };
    existingReviewResult = { data: { id: 'rev-existing' }, error: null };
    await expect(
      service.createReview({ productModelId: 'm-1', orderId: 'ord-1', rating: 5 }, principal),
    ).rejects.toThrow(ConflictException);

    // Valid completed order review succeeds
    existingReviewResult = { data: null, error: null };
    const created = await service.createReview(
      { productModelId: 'm-1', orderId: 'ord-1', rating: 5, comment: 'Xe chạy rất êm' },
      principal,
    );
    expect(created).toMatchObject({ id: 'rev-1', product_model_id: 'm-1' });
  });
});
