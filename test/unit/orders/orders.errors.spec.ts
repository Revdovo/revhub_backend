import { OrdersService } from '../../../src/orders/orders.service';
import type { PaymentsService } from '../../../src/payments/payments.service';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

describe('OrdersService database error propagation', () => {
  const buyer = { userId: 'cust-1', role: 'CUSTOMER' as const };
  const seller = { userId: 'sale-1', role: 'SELLER' as const };
  const boom = { message: 'db down', code: 'XX000' };

  const makeChain = (result: unknown) => {
    const chain: Record<string, unknown> = {};
    for (const key of ['select', 'eq', 'is', 'order', 'in']) chain[key] = jest.fn(() => chain);
    chain.range = jest.fn().mockResolvedValue(result);
    chain.maybeSingle = jest.fn().mockResolvedValue(result);
    return chain;
  };
  const makeSvc = (result: unknown) => {
    const rpcResult = { data: null, error: boom };
    const rpc = jest.fn().mockReturnValue({ single: jest.fn().mockResolvedValue(rpcResult), then: (r: (v: unknown) => void) => Promise.resolve(rpcResult).then(r) });
    const supabase = { client: { from: jest.fn(() => makeChain(result)), rpc } } as unknown as SupabaseService;
    const payments = { expireStripeSessionForOrder: jest.fn().mockResolvedValue(true) } as unknown as PaymentsService;
    return new OrdersService(supabase, payments);
  };
  const failing = () => makeSvc({ data: null, error: boom, count: null });

  it('propagates read errors', async () => {
    await expect(failing().staffOrder('o1')).rejects.toMatchObject({ message: 'db down' });
    await expect(failing().listStaffOrders(seller, 1, 10)).rejects.toMatchObject({ message: 'db down' });
    await expect(failing().staffOrderDetail('o1', seller)).rejects.toMatchObject({ message: 'db down' });
    await expect(failing().checkout('v', 'k', {}, buyer)).rejects.toMatchObject({ message: 'db down' });
    await expect(failing().cancelPending('o1', buyer)).rejects.toMatchObject({ message: 'db down' });
    await expect(failing().recordDealerBalance('o1', 'k', seller)).rejects.toMatchObject({ message: 'db down' });
  });

  it('propagates rpc errors', async () => {
    const ok = makeSvc({ data: { id: 'o1', buyer_id: 'cust-1', assigned_seller_id: 'sale-1', status: 'DEPOSITED' }, error: null });
    await expect(ok.scheduleAppointment('o1', '2026-08-01T10:00:00Z', buyer)).rejects.toMatchObject({ message: 'db down' });
    await expect(ok.staffScheduleAppointment('o1', '2026-08-01T10:00:00Z', seller)).rejects.toMatchObject({ message: 'db down' });
    await expect(ok.recordDealerBalance('o1', 'k', seller)).rejects.toMatchObject({ message: 'db down' });
    await expect(ok.cancelPending('o1', buyer)).rejects.toMatchObject({ message: 'db down' });
    await expect(ok.transition('o1', 'READY_FOR_HANDOVER', undefined, seller)).rejects.toMatchObject({ message: 'db down' });
  });

  it('defaults optional values when lists have no rows', async () => {
    const svc = makeSvc({ data: null, error: null, count: null });
    await expect(svc.listStaffOrders({ userId: 'a', role: 'ADMIN' }, 1, 5)).resolves.toEqual({ data: [], page: 1, pageSize: 5, total: 0 });
  });
});
