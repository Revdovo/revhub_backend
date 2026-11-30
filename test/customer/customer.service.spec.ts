import { BadRequestException, ConflictException } from '@nestjs/common';
import { CustomerService } from '../../src/customer/customer.service';
import { SupabaseService } from '../../src/common/supabase/supabase.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';

function makeService(orderStatus = 'COMPLETED', existingReview: { id: string } | null = null) {
  const insert = jest.fn().mockReturnValue({
    select: jest.fn().mockReturnValue({
      single: jest.fn().mockResolvedValue({ data: { id: 'review-id', order_id: ORDER_ID }, error: null }),
    }),
  });
  const from = jest.fn((table: string) => {
    const query: any = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      is: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn(),
      insert,
    };
    query.maybeSingle.mockResolvedValue(table === 'product_models'
      ? { data: { id: PRODUCT_ID }, error: null }
      : table === 'orders'
        ? { data: { id: ORDER_ID, status: orderStatus, order_items: [{ product_id: PRODUCT_ID }] }, error: null }
        : { data: existingReview, error: null });
    return query;
  });
  const supabase = { client: { from } } as unknown as SupabaseService;
  return { service: new CustomerService(supabase), insert };
}

const input = { productModelId: PRODUCT_ID, orderId: ORDER_ID, ratingFuel: 4, ratingComfort: 5, comment: 'Rất hài lòng', language: 'vi' as const };
const user = { userId: USER_ID, role: 'CUSTOMER' as const };

describe('CustomerService order reviews', () => {
  it('persists a review against the completed order', async () => {
    const { service, insert } = makeService();
    await service.createReview(input, user);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ order_id: ORDER_ID, product_model_id: PRODUCT_ID, user_id: USER_ID }));
  });

  it('rejects a review when the order is not complete', async () => {
    const { service, insert } = makeService('PENDING');
    await expect(service.createReview(input, user)).rejects.toBeInstanceOf(BadRequestException);
    expect(insert).not.toHaveBeenCalled();
  });

  it('rejects a second review for the same order', async () => {
    const { service, insert } = makeService('COMPLETED', { id: 'existing-review' });
    await expect(service.createReview(input, user)).rejects.toBeInstanceOf(ConflictException);
    expect(insert).not.toHaveBeenCalled();
  });
});
