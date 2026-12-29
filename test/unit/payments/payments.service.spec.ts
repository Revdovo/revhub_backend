import { BadRequestException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { PaymentsService } from '../../../src/payments/payments.service';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

describe('PaymentsService', () => {
  const buyer = { userId: 'cust-1', role: 'CUSTOMER' as const };
  const admin = { userId: 'admin-1', role: 'ADMIN' as const };
  const originalFetch = global.fetch;

  afterAll(() => {
    global.fetch = originalFetch;
  });

  const makeMock = (envMap: Record<string, unknown> = {}) => {
    const rpc = jest.fn().mockResolvedValue({ data: { id: 'ref-1' }, error: null });
    const from = jest.fn();
    const supabase = { client: { rpc, from } } as unknown as SupabaseService;
    const config = {
      get: jest.fn((key: string, def?: unknown) => (key in envMap ? envMap[key] : def)),
      getOrThrow: jest.fn((key: string) => envMap[key] ?? 'https://revhub.vn'),
    } as unknown as ConfigService;
    return { svc: new PaymentsService(supabase, config), rpc, from };
  };

  it('creates customer deposit refund request via RPC', async () => {
    const { svc, rpc } = makeMock();
    await expect(svc.createCustomerDepositRefundRequest('ord-1', 'Đổi mẫu xe', buyer)).resolves.toEqual({ id: 'ref-1' });
    expect(rpc).toHaveBeenCalledWith('request_deposit_refund', {
      p_buyer_id: 'cust-1',
      p_order_id: 'ord-1',
      p_reason: 'Đổi mẫu xe',
    });
  });

  it('lists paginated admin refund requests with and without status filter', async () => {
    const { svc, from } = makeMock();
    const range = jest.fn().mockResolvedValue({ data: [{ id: 'r1' }], error: null, count: 1 });
    const order = jest.fn(() => ({ range }));
    const eq = jest.fn(() => ({ order }));
    from.mockReturnValue({ select: () => ({ eq, order }) });

    const res = await svc.adminRefundRequests(1, 20, 'PENDING');
    expect(res).toEqual({ data: [{ id: 'r1' }], page: 1, pageSize: 20, total: 1 });
    expect(eq).toHaveBeenCalledWith('status', 'PENDING');

    const resAll = await svc.adminRefundRequests(2, 10);
    expect(resAll.page).toBe(2);
    expect(resAll.pageSize).toBe(10);
  });

  it('decides deposit refund (REJECTED and APPROVED with Stripe refund call)', async () => {
    const { svc, rpc } = makeMock({ STRIPE_SECRET_KEY: 'sk_test_123' });
    rpc.mockResolvedValueOnce({ data: { request: { id: 'req-1', status: 'REJECTED' } }, error: null });
    await svc.decideDepositRefund('req-1', 'REJECTED', 'Không hợp lệ', admin);
    expect(rpc).toHaveBeenCalledWith('decide_deposit_refund', expect.objectContaining({ p_decision: 'REJECTED' }));

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 're_123', status: 'succeeded' }),
    } as Response);
    rpc
      .mockResolvedValueOnce({
        data: {
          request: { id: 'req-2', status: 'APPROVED', amount: 2_000_000, order_id: 'o2', idempotency_key: 'ik-2' },
          depositPayment: { provider: 'stripe', provider_ref: 'cs_2' },
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { status: 'REFUNDED' }, error: null });

    const approved = await svc.decideDepositRefund('req-2', 'APPROVED', 'Hợp lệ', admin);
    expect(approved).toMatchObject({ id: 'req-2', status: 'APPROVED' });
  });

  it('throws ServiceUnavailableException when Stripe secret is missing or placeholder', async () => {
    const { svc } = makeMock({ STRIPE_SECRET_KEY: 'replace-me-example' });
    await expect(
      (svc as unknown as { stripeRequest: (f: URLSearchParams, k: string) => Promise<unknown> }).stripeRequest(new URLSearchParams(), 'k1'),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('verifies Stripe webhook signature and settles checkout.session.completed, expired, and refund.updated', async () => {
    const secret = 'whsec_test_123456';
    const { svc, rpc, from } = makeMock({ STRIPE_WEBHOOK_SECRET: secret });
    const sign = (raw: Buffer) => {
      const ts = Math.floor(Date.now() / 1000);
      const sig = createHmac('sha256', secret).update(`${ts}.${raw.toString('utf8')}`).digest('hex');
      return `t=${ts},v1=${sig}`;
    };

    const rawCompleted = Buffer.from(
      JSON.stringify({
        id: 'evt_1',
        type: 'checkout.session.completed',
        data: { object: { id: 'cs_1', payment_status: 'paid', currency: 'vnd', amount_total: 2_000_000, client_reference_id: 'ord-1', metadata: { order_id: 'ord-1', buyer_id: 'cust-1' } } },
      }),
    );

    await expect(svc.handleStripeWebhook(rawCompleted, undefined)).rejects.toThrow(ForbiddenException);
    await expect(svc.handleStripeWebhook(rawCompleted, 't=123,v1=0000')).rejects.toThrow(ForbiddenException);

    from
      .mockReturnValueOnce({
        select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { order_id: 'ord-1', session_id: 'cs_1', amount: 2_000_000, buyer_id: 'cust-1' }, error: null }) }) }),
      })
      .mockReturnValueOnce({
        select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'ord-1', status: 'PENDING' }, error: null }) }) }) }),
      });
    rpc.mockResolvedValueOnce({ data: { status: 'DEPOSITED' }, error: null });
    await expect(svc.handleStripeWebhook(rawCompleted, sign(rawCompleted))).resolves.toEqual({ received: true });

    const rawRefund = Buffer.from(
      JSON.stringify({ id: 'evt_2', type: 'refund.updated', data: { object: { id: 're_1', status: 'succeeded', metadata: { refund_request_id: 'req-1' } } } }),
    );
    rpc.mockResolvedValueOnce({ data: {}, error: null });
    await expect(svc.handleStripeWebhook(rawRefund, sign(rawRefund))).resolves.toEqual({ received: true });

    const rawExpired = Buffer.from(
      JSON.stringify({ id: 'evt_3', type: 'checkout.session.expired', data: { object: { id: 'cs_1', metadata: { order_id: 'ord-1' } } } }),
    );
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { buyer_id: 'cust-1', session_id: 'cs_1' }, error: null }) }) }),
    });
    rpc.mockResolvedValueOnce({ data: {}, error: null });
    await expect(svc.handleStripeWebhook(rawExpired, sign(rawExpired))).resolves.toEqual({ received: true });
  });

  it('rejects completeLocalDemo when PAYMENT_SKIP_VERIFY is disabled', async () => {
    const { svc } = makeMock({ NODE_ENV: 'test', PAYMENT_SKIP_VERIFY: false });
    await expect(svc.completeLocalDemo('o1', 'success', buyer)).rejects.toThrow(NotFoundException);
    expect(BadRequestException).toBeDefined();
  });

  it('completes local demo payment and cancels local demo checkout when PAYMENT_SKIP_VERIFY=true', async () => {
    const { svc, from, rpc } = makeMock({ NODE_ENV: 'test', PAYMENT_SKIP_VERIFY: true });
    from
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', buyer_id: 'cust-1', status: 'PENDING' }, error: null }) }) }) }) }) })
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { session_id: 'loc_1', amount: 2_000_000, provider: 'local' }, error: null }) }) }) }) });
    rpc.mockResolvedValueOnce({ data: { status: 'DEPOSITED' }, error: null });
    await expect(svc.completeLocalDemo('o1', 'success', buyer)).resolves.toEqual({ status: 'DEPOSITED' });

    from
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', buyer_id: 'cust-1', status: 'PENDING' }, error: null }) }) }) }) }) })
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { session_id: 'loc_1', amount: 2_000_000, provider: 'local' }, error: null }) }) }) }) });
    rpc.mockResolvedValueOnce({ data: { status: 'CANCELLED' }, error: null });
    await expect(svc.completeLocalDemo('o1', 'cancel', buyer)).resolves.toEqual({ status: 'CANCELLED' });
  });

  it('verifies checkout session for already-settled, missing-stored, and paid Stripe sessions', async () => {
    const { svc, from, rpc } = makeMock({ STRIPE_SECRET_KEY: 'sk_test_1' });
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', buyer_id: 'cust-1', status: 'DEPOSITED' }, error: null }) }) }) }) }),
    });
    await expect(svc.verifyCheckoutSession('o1', buyer)).resolves.toEqual({ status: 'DEPOSITED', settled: true });

    from
      .mockReturnValueOnce({
        select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', buyer_id: 'cust-1', status: 'PENDING' }, error: null }) }) }) }) }),
      })
      .mockReturnValueOnce({
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { order_id: 'o1', session_id: 'cs_1', amount: 2_000_000, buyer_id: 'cust-1', provider: 'stripe' }, error: null }) }) }) }),
      })
      .mockReturnValueOnce({
        select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', status: 'PENDING' }, error: null }) }) }) }),
      });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'cs_1', payment_status: 'paid', status: 'complete', currency: 'vnd', amount_total: 2_000_000, client_reference_id: 'o1', metadata: { order_id: 'o1', buyer_id: 'cust-1' } }),
    } as Response);
    rpc.mockResolvedValueOnce({ data: { status: 'DEPOSITED' }, error: null });

    await expect(svc.verifyCheckoutSession('o1', buyer, 'cs_1')).resolves.toEqual({
      status: 'DEPOSITED',
      settled: true,
      paymentStatus: 'paid',
    });
  });

  it('creates local demo checkout session and expires Stripe sessions safely', async () => {
    const { svc, from, rpc } = makeMock({ NODE_ENV: 'test', PAYMENT_SKIP_VERIFY: true, WEB_ORIGIN: 'http://localhost:3000' });
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', buyer_id: 'cust-1', status: 'PENDING', deposit_amount: 2_000_000 }, error: null }) }) }) }) }),
    });
    rpc.mockResolvedValueOnce({
      data: { attempt: { id: 'att-1', provider: 'local', provider_idempotency_key: 'ik-1', amount: 2_000_000, expires_at: '2026-07-01' }, reused: false },
      error: null,
    });
    rpc.mockResolvedValueOnce({ data: {}, error: null });

    const created = await svc.createCheckoutSession('o1', buyer);
    expect(created).toMatchObject({ mode: 'local', sessionId: 'local_att-1' });

    from
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }) }) }) }) })
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { provider: 'local', session_id: 'loc_1' }, error: null }) }) }) });
    await expect(svc.expireStripeSessionForOrder('o1')).resolves.toBe(true);
  });

  it('creates Stripe checkout session and handles Stripe session expiration paths', async () => {
    const { svc, from, rpc } = makeMock({ STRIPE_SECRET_KEY: 'sk_test_1', WEB_ORIGIN: 'https://revhub.vn' });
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'o1', buyer_id: 'cust-1', status: 'PENDING', deposit_amount: 2_000_000 }, error: null }) }) }) }) }),
    });
    rpc.mockResolvedValueOnce({
      data: { attempt: { id: 'att-s1', provider: 'stripe', provider_idempotency_key: 'ik-s1', amount: 2_000_000, expires_at: '2026-07-01' }, reused: false },
      error: null,
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'cs_live_1', url: 'https://stripe.test/pay', expires_at: 1800000000 }),
    } as Response);
    rpc.mockResolvedValueOnce({ data: {}, error: null });

    const stripeRes = await svc.createCheckoutSession('o1', buyer);
    expect(stripeRes).toMatchObject({ mode: 'stripe', sessionId: 'cs_live_1', url: 'https://stripe.test/pay' });

    from
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }) }) }) }) })
      .mockReturnValueOnce({ select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { provider: 'stripe', session_id: 'cs_live_1' }, error: null }) }) }) });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'expired' }) } as Response);
    await expect(svc.expireStripeSessionForOrder('o1')).resolves.toBe(true);
  });

  const attemptRow = (data: unknown) => ({
    select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data, error: null }) }) }) }),
  });
  const sessionRow = (data: unknown) => ({
    select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data, error: null }) }) }),
  });

  it('does not expire a Stripe session while an attempt is still being created', async () => {
    const { svc, from } = makeMock({ STRIPE_SECRET_KEY: 'sk_test_1' });
    from.mockReturnValueOnce(attemptRow({ status: 'CREATING' }));
    await expect(svc.expireStripeSessionForOrder('o1')).resolves.toBe(false);
  });

  it('refuses to release a Stripe session without a server key', async () => {
    const { svc, from } = makeMock();
    from.mockReturnValueOnce(attemptRow(null)).mockReturnValueOnce(sessionRow({ provider: 'stripe', session_id: 'cs_x' }));
    await expect(svc.expireStripeSessionForOrder('o1')).rejects.toThrow(ServiceUnavailableException);
  });

  it('resolves expire outcome from the live Stripe session state', async () => {
    const { svc, from } = makeMock({ STRIPE_SECRET_KEY: 'sk_test_1' });
    const queue = () => from.mockReturnValueOnce(attemptRow(null)).mockReturnValueOnce(sessionRow({ provider: 'stripe', session_id: 'cs_x' }));

    queue();
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: false } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'complete' }) } as Response);
    await expect(svc.expireStripeSessionForOrder('o1')).resolves.toBe(false);

    queue();
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: false } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'open' }) } as Response);
    await expect(svc.expireStripeSessionForOrder('o1')).rejects.toThrow(ServiceUnavailableException);

    queue();
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: false } as Response).mockResolvedValueOnce({ ok: false } as Response);
    await expect(svc.expireStripeSessionForOrder('o1')).rejects.toThrow(ServiceUnavailableException);
  });

  it('keeps an approved refund pending when Stripe has no payment intent', async () => {
    const { svc, rpc } = makeMock({ STRIPE_SECRET_KEY: 'sk_test_1' });
    rpc.mockResolvedValueOnce({
      data: { request: { id: 'req-2', amount: 2_000_000, idempotency_key: 'ik', status: 'APPROVED' }, providerSessionId: 'cs_1' },
      error: null,
    });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'cs_1' }) } as Response);
    await expect(svc.decideDepositRefund('req-2', 'APPROVED', undefined, admin)).rejects.toThrow(ServiceUnavailableException);
    expect(rpc).toHaveBeenCalledWith('record_deposit_refund_result', expect.objectContaining({ p_provider_status: 'request_error_retryable' }));
  });

  it('returns the claimed request without calling Stripe when there is no provider session', async () => {
    const { svc, rpc } = makeMock({ STRIPE_SECRET_KEY: 'sk_test_1' });
    rpc.mockResolvedValueOnce({ data: { request: { id: 'req-3', status: 'APPROVED' }, providerSessionId: null }, error: null });
    global.fetch = jest.fn();
    await expect(svc.decideDepositRefund('req-3', 'APPROVED', 'ok', admin)).resolves.toEqual({ id: 'req-3', status: 'APPROVED' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('allows an assigned seller or admin to submit a deposit refund request and blocks unassigned sellers', async () => {
    const seller = { userId: 'sell-1', role: 'SELLER' as const };
    const orderQuery = (data: unknown, error: unknown = null) => ({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data, error }) }) }) }),
    });

    const { svc, from, rpc } = makeMock();
    from.mockReturnValueOnce(orderQuery({ id: 'ord-1', buyer_id: 'cust-1', assigned_seller_id: 'sell-1', status: 'DEPOSITED' }));
    await expect(svc.createStaffDepositRefundRequest('ord-1', 'Khách đổi mẫu xe khác', seller)).resolves.toEqual({ id: 'ref-1' });
    expect(rpc).toHaveBeenCalledWith('request_deposit_refund', {
      p_buyer_id: 'cust-1',
      p_order_id: 'ord-1',
      p_reason: '[Seller yêu cầu] Khách đổi mẫu xe khác',
    });

    from.mockReturnValueOnce(orderQuery({ id: 'ord-1', buyer_id: 'cust-1', assigned_seller_id: 'sell-2', status: 'DEPOSITED' }));
    await expect(svc.createStaffDepositRefundRequest('ord-1', '[Admin yêu cầu] Khách yêu cầu qua hotline', admin)).resolves.toEqual({ id: 'ref-1' });
    expect(rpc).toHaveBeenLastCalledWith('request_deposit_refund', {
      p_buyer_id: 'cust-1',
      p_order_id: 'ord-1',
      p_reason: '[Admin yêu cầu] Khách yêu cầu qua hotline',
    });

    from.mockReturnValueOnce(orderQuery({ id: 'ord-2', buyer_id: 'cust-2', assigned_seller_id: 'sell-2', status: 'DEPOSITED' }));
    await expect(svc.createStaffDepositRefundRequest('ord-2', 'Không phải đơn của seller', seller)).rejects.toThrow(NotFoundException);

    from.mockReturnValueOnce(orderQuery(null));
    await expect(svc.createStaffDepositRefundRequest('ord-missing', 'Không tồn tại', seller)).rejects.toThrow(NotFoundException);

    const dbErr = new Error('DB read error');
    from.mockReturnValueOnce(orderQuery(null, dbErr));
    await expect(svc.createStaffDepositRefundRequest('ord-err', 'Lỗi DB', admin)).rejects.toThrow('DB read error');

    from.mockReturnValueOnce(orderQuery({ id: 'ord-1', buyer_id: 'cust-1', assigned_seller_id: 'sell-1', status: 'DEPOSITED' }));
    rpc.mockResolvedValueOnce({ data: null, error: new Error('RPC rejected') });
    await expect(svc.createStaffDepositRefundRequest('ord-1', 'Đơn không hợp lệ', seller)).rejects.toThrow('RPC rejected');
  });
});
