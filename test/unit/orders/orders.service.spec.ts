import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OrdersService } from '../../../src/orders/orders.service';
import type { PaymentsService } from '../../../src/payments/payments.service';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

const sellableSpecs = {
  curbWeightKg: 94,
  lengthMm: 1871,
  widthMm: 686,
  heightMm: 1101,
  wheelbaseMm: 1255,
  seatHeightMm: 785,
  groundClearanceMm: 130,
  fuelTankL: 4.9,
  frontTire: '80/90-16',
  rearTire: '90/90-14',
};

describe('OrdersService', () => {
  const buyer = { userId: 'cust-1', role: 'CUSTOMER' as const };
  const seller = { userId: 'sale-1', role: 'SELLER' as const };
  const admin = { userId: 'admin-1', role: 'ADMIN' as const };

  const makeMock = () => {
    const rpc = jest.fn().mockReturnValue({ single: jest.fn().mockResolvedValue({ data: { id: 'ord-1', status: 'PENDING' }, error: null }) });
    const from = jest.fn();
    const supabase = { client: { rpc, from } } as unknown as SupabaseService;
    const payments = { expireStripeSessionForOrder: jest.fn().mockResolvedValue(true) } as unknown as PaymentsService;
    return { svc: new OrdersService(supabase, payments), rpc, from, payments };
  };

  it('throws NotFoundException when staffOrder cannot find order', async () => {
    const { svc, from } = makeMock();
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }) }) }) }),
    });
    await expect(svc.staffOrder('ord-404')).rejects.toThrow(NotFoundException);
  });

  it('forbids unassigned seller from transitioning another seller order', async () => {
    const { svc, from } = makeMock();
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', assigned_seller_id: 'other', status: 'PENDING' }, error: null }) }) }) }),
    });
    await expect(svc.transition('o1', 'CANCELLED', 'reason', seller)).rejects.toMatchObject({ code: '42501' });
  });

  it('blocks direct manual transition from PENDING->DEPOSITED and DEPOSITED->DOCS_PROCESSING', async () => {
    const { svc, from } = makeMock();
    from.mockReturnValue({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', assigned_seller_id: 'sale-1', status: 'PENDING' }, error: null }) }) }) }),
    });
    await expect(svc.transition('o1', 'DEPOSITED', undefined, admin)).rejects.toThrow(BadRequestException);

    from.mockReturnValue({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', assigned_seller_id: 'sale-1', status: 'DEPOSITED' }, error: null }) }) }) }),
    });
    await expect(svc.transition('o1', 'DOCS_PROCESSING', undefined, admin)).rejects.toThrow(BadRequestException);
  });

  it('expires Stripe session when cancelling PENDING order, and blocks cancelling paid order', async () => {
    const { svc, from, payments, rpc } = makeMock();
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', assigned_seller_id: 'sale-1', status: 'PENDING' }, error: null }) }) }) }),
    });
    await svc.transition('o1', 'CANCELLED', 'Khách đổi ý', seller);
    expect(payments.expireStripeSessionForOrder).toHaveBeenCalledWith('o1');
    expect(rpc).toHaveBeenCalledWith('transition_order', expect.objectContaining({ p_new_status: 'CANCELLED' }));

    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', assigned_seller_id: 'sale-1', status: 'DEPOSITED' }, error: null }) }) }) }),
    });
    await expect(svc.transition('o1', 'CANCELLED', 'reason', admin)).rejects.toThrow(BadRequestException);
  });

  it('rejects checkout for inactive, missing-image, or incomplete-spec variants', async () => {
    const { svc, from } = makeMock();
    from
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { value: 2_000_000 }, error: null }) }) }) })
      .mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            is: () => ({
              maybeSingle: jest.fn().mockResolvedValue({
                data: { color: 'Đen', product_models: { is_active: true, deleted_at: null, base_price: 35_000_000, category: 'SCOOTER', specs: {}, product_images: [] } },
                error: null,
              }),
            }),
          }),
        }),
      });
    await expect(svc.checkout('var-1', 'idem-1', { province: 'TP. Hồ Chí Minh', paperworkPackage: 'FULL' }, buyer)).rejects.toThrow(NotFoundException);
  });

  it('calculates major-city registration & plate fees and calls create_order RPC on checkout', async () => {
    const { svc, from, rpc } = makeMock();
    from
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { value: 2_000_000 }, error: null }) }) }) })
      .mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            is: () => ({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  color: 'Đen',
                  product_models: {
                    is_active: true,
                    deleted_at: null,
                    base_price: 50_000_000,
                    category: 'SCOOTER',
                    specs: sellableSpecs,
                    product_images: [{ id: 'img-1', source_url: 'https://img.test/a.jpg' }],
                  },
                },
                error: null,
              }),
            }),
          }),
        }),
      });

    (svc as unknown as { payments: { createCheckoutSession: jest.Mock } }).payments.createCheckoutSession = jest
      .fn()
      .mockResolvedValue({ url: 'https://checkout.test/1', mode: 'stripe' });

    await svc.checkout('var-1', 'idem-1', { province: 'TP. Hồ Chí Minh', paperworkPackage: 'FULL' }, buyer);
    expect(rpc).toHaveBeenCalledWith(
      'create_order',
      expect.objectContaining({
        p_buyer_id: 'cust-1',
        p_variant_id: 'var-1',
        p_fees_snapshot: { registration: 2_500_000, licensePlate: 4_000_000, insurance: 66_000, service: 1_500_000, delivery: 0 },
        p_deposit_amount: 2_000_000,
      }),
    );
  });

  it('cancels pending order for owner and rejects missing order', async () => {
    const { svc, from, rpc } = makeMock();
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }) }) }) }) }),
    });
    await expect(svc.cancelPending('o-missing', buyer)).rejects.toThrow(NotFoundException);

    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1' }, error: null }) }) }) }) }),
    });
    await svc.cancelPending('o1', buyer);
    expect(rpc).toHaveBeenCalledWith('cancel_pending_checkout', { p_order_id: 'o1', p_buyer_id: 'cust-1' });
  });

  it('schedules customer & staff appointments and records dealer balance', async () => {
    const { svc, from, rpc } = makeMock();
    await expect(svc.scheduleAppointment('o1', 'bad-date', buyer)).rejects.toThrow(BadRequestException);
    await svc.scheduleAppointment('o1', '2026-07-01T09:00:00Z', buyer);
    expect(rpc).toHaveBeenCalledWith('schedule_order_appointment', expect.objectContaining({ p_order_id: 'o1', p_buyer_id: 'cust-1' }));

    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', assigned_seller_id: 'sale-1' }, error: null }) }) }) }),
    });
    await svc.recordDealerBalance('o1', 'idem-bal', seller);
    expect(rpc).toHaveBeenCalledWith('record_dealer_balance', expect.objectContaining({ p_order_id: 'o1', p_idempotency_key: 'dealer:o1:idem-bal' }));
  });

  it('lists staff orders scoped to seller and fetches staffOrderDetail', async () => {
    const { svc, from } = makeMock();
    const range = jest.fn().mockResolvedValue({ data: [], error: null, count: 0 });
    const order = jest.fn(() => ({ range }));
    const eq = jest.fn(() => ({ order }));
    const is = jest.fn(() => ({ eq, order }));
    from.mockReturnValueOnce({ select: () => ({ is }) });
    await expect(svc.listStaffOrders(seller, 1, 20)).resolves.toEqual({ data: [], page: 1, pageSize: 20, total: 0 });
    expect(eq).toHaveBeenCalledWith('assigned_seller_id', 'sale-1');

    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }) }) }) }),
    });
    await expect(svc.staffOrderDetail('o-404', seller)).rejects.toThrow(NotFoundException);
  });

  const depositMock = (value: number) => ({
    select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { value }, error: null }) }) }),
  });
  const variantMock = () => ({
    select: () => ({
      eq: () => ({
        is: () => ({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              color: 'Đỏ',
              product_models: {
                is_active: true,
                deleted_at: null,
                base_price: 40_000_000,
                category: 'ELECTRIC',
                specs: sellableSpecs,
                product_images: [{ id: 'img-1', source_url: 'https://img.test/a.jpg' }],
              },
            },
            error: null,
          }),
        }),
      }),
    }),
  });
  const orderLookup = (data: Record<string, unknown> | null) => ({
    select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data, error: null }) }) }) }),
  });

  it('computes non-major province SELF package fees in checkout', async () => {
    const { svc, from, rpc } = makeMock();
    from.mockReturnValueOnce(depositMock(2_000_000)).mockReturnValueOnce(variantMock());
    (svc as unknown as { payments: { createCheckoutSession: jest.Mock } }).payments.createCheckoutSession = jest
      .fn()
      .mockResolvedValue({ url: 'https://checkout.test/2', mode: 'demo' });
    await svc.checkout('var-1', 'idem-2', { province: 'Bình Dương', paperworkPackage: 'SELF' }, buyer);
    expect(rpc).toHaveBeenCalledWith(
      'create_order',
      expect.objectContaining({
        p_fees_snapshot: { registration: 800_000, licensePlate: 150_000, insurance: 66_000, service: 0, delivery: 0 },
      }),
    );
  });

  it('cancels the pending checkout when payment session creation fails without an attempt', async () => {
    const { svc, from, rpc } = makeMock();
    from
      .mockReturnValueOnce(depositMock(2_000_000))
      .mockReturnValueOnce(variantMock())
      .mockReturnValueOnce({
        select: () => ({ eq: () => ({ in: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }) }) }) }),
      });
    (svc as unknown as { payments: { createCheckoutSession: jest.Mock } }).payments.createCheckoutSession = jest
      .fn()
      .mockRejectedValue(new Error('stripe down'));
    await expect(svc.checkout('var-1', 'idem-3', { province: 'Hà Nội', paperworkPackage: 'FULL' }, buyer)).rejects.toThrow('stripe down');
    expect(rpc).toHaveBeenCalledWith('cancel_pending_checkout', { p_order_id: 'ord-1', p_buyer_id: 'cust-1' });
  });

  it('rejects checkout when the deposit configuration is invalid', async () => {
    const { svc, from } = makeMock();
    from.mockReturnValueOnce(depositMock(0));
    await expect(svc.checkout('var-1', 'idem-4', { province: 'Hà Nội' }, buyer)).rejects.toThrow('Deposit configuration is invalid');
  });

  it('lists staff orders for admin without the seller filter', async () => {
    const { svc, from } = makeMock();
    const range = jest.fn().mockResolvedValue({ data: [], error: null, count: 0 });
    const order = jest.fn(() => ({ range }));
    const eq = jest.fn(() => ({ order }));
    const is = jest.fn(() => ({ eq, order }));
    from.mockReturnValueOnce({ select: () => ({ is }) });
    await svc.listStaffOrders(admin, 2, 10);
    expect(eq).not.toHaveBeenCalled();
    expect(range).toHaveBeenCalledWith(10, 19);
  });

  it('validates staff appointment scheduling', async () => {
    const { svc, from, rpc } = makeMock();
    await expect(svc.staffScheduleAppointment('o1', 'bad-date', seller)).rejects.toThrow(BadRequestException);

    from.mockReturnValueOnce(orderLookup({ id: 'o1', buyer_id: 'cust-1', assigned_seller_id: 'other', status: 'DEPOSITED' }));
    await expect(svc.staffScheduleAppointment('o1', '2026-08-01T10:00:00Z', seller)).rejects.toThrow(NotFoundException);

    from.mockReturnValueOnce(orderLookup({ id: 'o1', buyer_id: 'cust-1', assigned_seller_id: 'sale-1', status: 'DEPOSITED' }));
    await svc.staffScheduleAppointment('o1', '2026-08-01T10:00:00Z', seller);
    expect(rpc).toHaveBeenCalledWith('schedule_order_appointment', expect.objectContaining({ p_order_id: 'o1', p_buyer_id: 'cust-1' }));
  });

  it('refuses to cancel a pending order whose payment is completing', async () => {
    const { svc, from, payments } = makeMock();
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1' }, error: null }) }) }) }) }),
    });
    (payments.expireStripeSessionForOrder as jest.Mock).mockResolvedValueOnce(false);
    await expect(svc.cancelPending('o1', buyer)).rejects.toThrow(BadRequestException);
  });

  it('hides orders from unassigned sellers when recording dealer balance', async () => {
    const { svc, from } = makeMock();
    from.mockReturnValueOnce(orderLookup({ id: 'o1', assigned_seller_id: 'other' }));
    await expect(svc.recordDealerBalance('o1', 'k', seller)).rejects.toThrow(NotFoundException);
  });
});
