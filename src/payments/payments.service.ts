import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { RequestPrincipal } from '../common/auth/auth.policy';

type StripeSession = { id: string; status?: string; url?: string; expires_at?: number; payment_status?: string; amount_total?: number; currency?: string; metadata?: Record<string, string>; client_reference_id?: string };
type StripeRefund = { id: string; status?: string; payment_intent?: string | { id: string }; metadata?: Record<string, string> };
type StripeErrorPayload = { error?: { type?: string; code?: string; param?: string; message?: string } };
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly requestTimes = new Map<string, number[]>();
  constructor(private readonly supabase: SupabaseService, private readonly config: ConfigService) {}

  private secret(name: 'STRIPE_SECRET_KEY' | 'STRIPE_WEBHOOK_SECRET') {
    const value = this.config.get<string>(name)?.trim() ?? '';
    return /replace[-_ ]?me|placeholder|example/i.test(value) ? '' : value;
  }

  private enforceRateLimit(key: string) {
    const now = Date.now();
    if (this.requestTimes.size > 1000) {
      for (const [entryKey, timestamps] of this.requestTimes) {
        const active = timestamps.filter((time) => now - time < 60_000);
        if (active.length === 0) this.requestTimes.delete(entryKey);
        else this.requestTimes.set(entryKey, active);
      }
      while (this.requestTimes.size >= 2000) {
        const oldestKey = this.requestTimes.keys().next().value;
        if (!oldestKey) break;
        this.requestTimes.delete(oldestKey);
      }
    }
    const recent = (this.requestTimes.get(key) ?? []).filter((time) => now - time < 60_000);
    if (recent.length >= 10) throw new BadRequestException('Too many payment requests; retry shortly');
    recent.push(now);
    this.requestTimes.set(key, recent);
  }

  private async stripeRequest(form: URLSearchParams, idempotencyKey: string) {
    const secret = this.secret('STRIPE_SECRET_KEY');
    if (!secret) throw new ServiceUnavailableException('Stripe is not configured');
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': idempotencyKey }, body: form });
    const payload = await response.json() as StripeSession & StripeErrorPayload;
    if (!response.ok) {
      this.logger.error(JSON.stringify({
        event: 'stripe_checkout_session_failed',
        httpStatus: response.status,
        stripeRequestId: response.headers.get('request-id') ?? undefined,
        type: payload.error?.type,
        code: payload.error?.code,
        param: payload.error?.param,
        message: payload.error?.message?.slice(0, 300),
      }));
      throw new ServiceUnavailableException('Payment provider is temporarily unavailable');
    }
    return payload;
  }

  private async stripeApi(path: string, method: 'GET' | 'POST', form?: URLSearchParams, idempotencyKey?: string) {
    const secret = this.secret('STRIPE_SECRET_KEY');
    if (!secret) throw new ServiceUnavailableException('Stripe is not configured');
    const headers: Record<string, string> = { Authorization: `Bearer ${secret}` };
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const response = await fetch(`https://api.stripe.com/v1/${path}`, { method, headers, ...(form ? { body: form } : {}) });
    const payload = await response.json() as StripeRefund & { error?: { message?: string } };
    if (!response.ok) {
      this.logger.error(`Stripe refund request failed (${response.status})`);
      throw new ServiceUnavailableException('Refund provider is temporarily unavailable');
    }
    return payload;
  }

  async createCustomerDepositRefundRequest(orderId: string, reason: string, user: RequestPrincipal) {
    const { data, error } = await this.supabase.client.rpc('request_deposit_refund', { p_buyer_id: user.userId, p_order_id: orderId, p_reason: reason });
    if (error) throw error;
    return data;
  }

  async createStaffDepositRefundRequest(orderId: string, reason: string, user: RequestPrincipal) {
    const { data: order, error: orderError } = await this.supabase.client
      .from('orders')
      .select('id,buyer_id,assigned_seller_id,status')
      .eq('id', orderId)
      .is('deleted_at', null)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order || (user.role !== 'ADMIN' && order.assigned_seller_id !== user.userId)) {
      throw new NotFoundException('Order not found');
    }
    const trimmed = reason.trim();
    const prefix = user.role === 'SELLER' ? '[Seller yêu cầu] ' : '[Admin yêu cầu] ';
    const formattedReason = (trimmed.startsWith(prefix) ? trimmed : `${prefix}${trimmed}`).slice(0, 1000);
    const { data, error } = await this.supabase.client.rpc('request_deposit_refund', {
      p_buyer_id: order.buyer_id,
      p_order_id: order.id,
      p_reason: formattedReason,
    });
    if (error) throw error;
    return data;
  }

  async adminRefundRequests(page: number, pageSize: number, status?: string) {
    const size = Math.min(50, Math.max(1, pageSize));
    let query = this.supabase.client.from('deposit_refund_requests').select('id,order_id,buyer_id,amount,reason,status,provider_status,failure_reason,reviewed_at,created_at,order:orders(order_code,status,assigned_seller_id)', { count: 'exact' });
    if (status) query = query.eq('status', status);
    const { data, error, count } = await query.order('created_at', { ascending: false }).range((Math.max(1,page)-1)*size,Math.max(1,page)*size-1);
    if (error) throw error;
    return { data: data ?? [], page: Math.max(1,page), pageSize: size, total: count ?? 0 };
  }

  async decideDepositRefund(requestId: string, decision: 'APPROVED'|'REJECTED', reason: string | undefined, user: RequestPrincipal) {
    const { data, error } = await this.supabase.client.rpc('decide_deposit_refund', { p_actor_id: user.userId, p_request_id: requestId, p_decision: decision, p_reason: reason ?? null });
    if (error) throw error;
    const claim = data as { request: { id: string; amount: number; idempotency_key: string; provider_refund_id?: string; status: string }; providerSessionId: string | null };
    if (decision === 'REJECTED' || claim.request.status === 'REFUNDED' || !claim.providerSessionId) return claim.request;
    try {
      const session = await this.stripeApi(`checkout/sessions/${encodeURIComponent(claim.providerSessionId)}`, 'GET') as StripeRefund;
      const paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
      if (!paymentIntent) throw new ServiceUnavailableException('Stripe payment intent is unavailable for this checkout');
      const form = new URLSearchParams({ payment_intent: paymentIntent, amount: String(Math.round(Number(claim.request.amount))), reason: 'requested_by_customer', 'metadata[refund_request_id]': claim.request.id });
      const refund = await this.stripeApi('refunds', 'POST', form, claim.request.idempotency_key) as StripeRefund;
      const state = ['succeeded','pending','failed','canceled'].includes(String(refund.status)) ? String(refund.status) : 'pending';
      const { data: result, error: resultError } = await this.supabase.client.rpc('record_deposit_refund_result', { p_request_id: claim.request.id, p_state: state, p_provider_refund_id: refund.id ?? null, p_provider_status: refund.status ?? 'pending', p_failure_reason: null, p_event_id: `sync:${refund.id}:${state}` });
      if (resultError) throw resultError;
      return result;
    } catch (cause) {
      // A transport error cannot prove Stripe did not accept the request. Keep it pending so
      // only an Admin retry with the same persisted idempotency key can reconcile the outcome.
      await this.supabase.client.rpc('record_deposit_refund_result', { p_request_id: claim.request.id, p_state: 'pending', p_provider_refund_id: claim.request.provider_refund_id ?? null, p_provider_status: 'request_error_retryable', p_failure_reason: 'Provider outcome is unknown; an Admin retry is required', p_event_id: `sync-error:${claim.request.id}:${claim.request.idempotency_key}` });
      throw cause;
    }
  }

  async expireStripeSessionForOrder(orderId: string) {
    const { data: attempt, error: attemptError } = await this.supabase.client.from('checkout_session_attempts').select('status').eq('order_id', orderId).eq('status', 'CREATING').maybeSingle();
    if (attemptError) throw attemptError;
    if (attempt) return false;
    const { data: session, error } = await this.supabase.client.from('checkout_payment_sessions').select('provider,session_id').eq('order_id', orderId).maybeSingle();
    if (error) throw error;
    if (!session || session.provider !== 'stripe') return true;
    const secret = this.secret('STRIPE_SECRET_KEY');
    if (!secret) throw new ServiceUnavailableException('Cannot safely release a Stripe checkout without its server key');
    const endpoint = `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(session.session_id)}`;
    const response = await fetch(`${endpoint}/expire`, { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
    if (response.ok) return true;
    const check = await fetch(endpoint, { headers: { Authorization: `Bearer ${secret}` } });
    if (!check.ok) throw new ServiceUnavailableException('Could not safely expire the payment session');
    const current = await check.json() as { status?: string };
    if (current.status === 'expired') return true;
    if (current.status === 'complete') return false;
    throw new ServiceUnavailableException('Could not safely expire the payment session');
  }

  async createCheckoutSession(orderId: string, user: RequestPrincipal) {
    this.enforceRateLimit(`checkout:${user.userId}`);
    const { data: order, error } = await this.supabase.client.from('orders').select('id,buyer_id,status,total_amount,deposit_amount').eq('id', orderId).eq('buyer_id', user.userId).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!order) throw new NotFoundException('Order not found');
    if (order.status !== 'PENDING' || Number(order.deposit_amount) <= 0) throw new BadRequestException('Order is not awaiting a deposit');
    const skip = this.config.get<boolean>('PAYMENT_SKIP_VERIFY') === true;
    const origin = this.config.getOrThrow<string>('WEB_ORIGIN');
    const provider = this.secret('STRIPE_SECRET_KEY') ? 'stripe' : 'local';
    if (provider === 'local') {
      if (!skip || this.config.get<string>('NODE_ENV') === 'production') throw new ServiceUnavailableException('Stripe is not configured');
    }
    const { data: claimData, error: claimError } = await this.supabase.client.rpc('claim_checkout_session', { p_order_id: order.id, p_buyer_id: user.userId, p_provider: provider });
    if (claimError) throw claimError;
    const claim = claimData as { attempt: { id: string; provider: 'stripe'|'local'; provider_idempotency_key: string; session_id?: string; checkout_url?: string; expires_at: string; amount: number }; reused: boolean };
    const attempt = claim.attempt;
    if (claim.reused && attempt.session_id && attempt.checkout_url) {
      if (attempt.provider === 'stripe') {
        const verification = await this.verifyCheckoutSession(order.id, user, attempt.session_id, true);
        if (verification.settled) {
          return { sessionId: attempt.session_id, mode: 'stripe' as const, settled: true, status: verification.status };
        }
      }
      return { url: attempt.checkout_url, sessionId: attempt.session_id, mode: attempt.provider };
    }
    if (attempt.provider === 'local') {
      const sessionId = `local_${attempt.id}`;
      const url = `${origin}/payment-demo/${order.id}`;
      const expiresAt = attempt.expires_at;
      const { error: completeError } = await this.supabase.client.rpc('complete_checkout_session_attempt', { p_attempt_id: attempt.id, p_buyer_id: user.userId, p_session_id: sessionId, p_url: url, p_expires_at: expiresAt });
      if (completeError) throw completeError;
      return { url, sessionId, mode: 'local' };
    }
    // The expiration is persisted at claim time so all concurrent/retry requests use identical Stripe parameters.
    const expiresAt = Math.floor(new Date(attempt.expires_at).getTime() / 1000);
    const form = new URLSearchParams({ mode: 'payment', 'allowed_payment_method_types[0]': 'card', success_url: `${origin}/orders/${order.id}?payment=return&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${origin}/orders/${order.id}?payment=cancelled`, client_reference_id: order.id, 'metadata[order_id]': order.id, 'metadata[buyer_id]': user.userId, 'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'vnd', 'line_items[0][price_data][unit_amount]': String(Math.round(Number(order.deposit_amount))), 'line_items[0][price_data][product_data][name]': `RevHub deposit ${order.id}`, expires_at: String(expiresAt) });
    const session = await this.stripeRequest(form, attempt.provider_idempotency_key);
    if (!session.url || !session.id || !session.expires_at) throw new ServiceUnavailableException('Payment provider returned an invalid session');
    const { error: completeError } = await this.supabase.client.rpc('complete_checkout_session_attempt', { p_attempt_id: attempt.id, p_buyer_id: user.userId, p_session_id: session.id, p_url: session.url, p_expires_at: new Date(session.expires_at * 1000).toISOString() });
    if (completeError) throw completeError;
    return { url: session.url, sessionId: session.id, mode: 'stripe' };
  }

  private async fetchStripeCheckoutSession(sessionId: string): Promise<StripeSession> {
    const secret = this.secret('STRIPE_SECRET_KEY');
    if (!secret) throw new ServiceUnavailableException('Stripe is not configured');
    const response = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${secret}` },
    });
    if (!response.ok) {
      this.logger.error(`Stripe checkout verification failed (${response.status})`);
      throw new ServiceUnavailableException('Payment provider is temporarily unavailable');
    }
    return await response.json() as StripeSession;
  }

  private async hasSettledDepositForSession(orderId: string, sessionId: string): Promise<boolean> {
    const { data, error } = await this.supabase.client
      .from('order_payments')
      .select('id')
      .eq('order_id', orderId)
      .eq('payment_kind', 'DEPOSIT')
      .eq('provider_ref', sessionId)
      .maybeSingle();
    if (error) throw error;
    return Boolean(data);
  }

  private async settleStripeDeposit(params: {
    eventId: string;
    orderId: string;
    sessionId: string;
    amount: number;
    currency: string;
  }): Promise<{ status: string; alreadySettled: boolean }> {
    const { data: currentOrder, error: orderError } = await this.supabase.client
      .from('orders')
      .select('id,status')
      .eq('id', params.orderId)
      .is('deleted_at', null)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!currentOrder) throw new NotFoundException('Order not found');

    if (currentOrder.status !== 'PENDING') {
      const settled = await this.hasSettledDepositForSession(params.orderId, params.sessionId);
      if (settled) return { status: String(currentOrder.status), alreadySettled: true };
    }

    const { data: rpcOrder, error: settleError } = await this.supabase.client.rpc('settle_checkout_deposit', {
      p_event_id: params.eventId,
      p_order_id: params.orderId,
      p_session_id: params.sessionId,
      p_amount: params.amount,
      p_currency: params.currency,
      p_demo: false,
    });

    if (settleError) {
      const pgError = settleError as { code?: string; message?: string };
      if (pgError.code === '23514' || /order is not awaiting payment/i.test(pgError.message ?? '')) {
        const settled = await this.hasSettledDepositForSession(params.orderId, params.sessionId);
        if (settled) {
          const { data: latestOrder } = await this.supabase.client
            .from('orders')
            .select('status')
            .eq('id', params.orderId)
            .maybeSingle();
          return { status: String(latestOrder?.status ?? 'DEPOSITED'), alreadySettled: true };
        }
      }
      throw settleError;
    }

    const updatedStatus = (rpcOrder as { status?: string } | null)?.status ?? 'DEPOSITED';
    return { status: updatedStatus, alreadySettled: false };
  }

  async verifyCheckoutSession(
    orderId: string,
    user: RequestPrincipal,
    expectedSessionId?: string,
    skipRateLimit = false,
  ): Promise<{ status: string; settled: boolean; paymentStatus?: string; sessionStatus?: string }> {
    if (!skipRateLimit) this.enforceRateLimit(`verify-payment:${user.userId}`);

    const { data: order, error } = await this.supabase.client
      .from('orders')
      .select('id,buyer_id,status,deposit_amount')
      .eq('id', orderId)
      .eq('buyer_id', user.userId)
      .is('deleted_at', null)
      .maybeSingle();
    if (error) throw error;
    if (!order) throw new NotFoundException('Order not found');

    if (order.status !== 'PENDING') {
      return { status: String(order.status), settled: order.status !== 'CANCELLED' };
    }

    const { data: stored, error: storedError } = await this.supabase.client
      .from('checkout_payment_sessions')
      .select('order_id,session_id,amount,buyer_id,provider')
      .eq('order_id', orderId)
      .eq('buyer_id', user.userId)
      .maybeSingle();
    if (storedError) throw storedError;
    if (!stored || stored.provider !== 'stripe') {
      return { status: String(order.status), settled: false };
    }

    const trimmedExpected = expectedSessionId?.trim();
    if (trimmedExpected && trimmedExpected !== stored.session_id) {
      throw new BadRequestException('Checkout session does not match this order');
    }

    if (!this.secret('STRIPE_SECRET_KEY')) {
      return { status: String(order.status), settled: false };
    }

    const stripeSession = await this.fetchStripeCheckoutSession(stored.session_id);
    if (
      stripeSession.id !== stored.session_id ||
      stripeSession.client_reference_id !== orderId ||
      stripeSession.metadata?.order_id !== orderId ||
      stripeSession.metadata?.buyer_id !== user.userId ||
      stripeSession.currency?.toLowerCase() !== 'vnd' ||
      Number(stripeSession.amount_total) !== Number(stored.amount)
    ) {
      throw new BadRequestException('Checkout amount, owner, or session does not match');
    }

    if (!this.verifyPaymentResult(stripeSession.payment_status === 'paid', orderId, stripeSession)) {
      return {
        status: String(order.status),
        settled: false,
        paymentStatus: stripeSession.payment_status ?? 'unpaid',
        sessionStatus: stripeSession.status,
      };
    }

    const settlement = await this.settleStripeDeposit({
      eventId: `verify:${stored.session_id}`,
      orderId,
      sessionId: stored.session_id,
      amount: Number(stored.amount),
      currency: stripeSession.currency ?? 'vnd',
    });

    return {
      status: settlement.status,
      settled: true,
      paymentStatus: 'paid',
    };
  }

  private verifyPaymentResult(paid: boolean, orderId: string, session: StripeSession) {
    if (this.config.get<boolean>('PAYMENT_SKIP_VERIFY') === true) {
      if (this.config.get<string>('NODE_ENV') === 'production') throw new ForbiddenException('Payment verification bypass is forbidden in production');
      this.logger.warn(`PAYMENT_SKIP_VERIFY bypass executed for order ${orderId}; do not deploy this mode`);
      return true;
    }
    return paid && session.payment_status === 'paid';
  }

  private validStripeSignature(rawBody: Buffer, signature?: string) {
    const secret = this.secret('STRIPE_WEBHOOK_SECRET');
    if (!signature || !secret) return false;
    const parts = signature.split(',').map((part) => part.split('='));
    const timestamp = parts.find(([key]) => key === 't')?.[1];
    const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value);
    if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 || !signatures.length) return false;
    const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
    return signatures.some((value) => { try { const candidate = Buffer.from(value, 'hex'); return candidate.length === expected.length && timingSafeEqual(candidate, expected); } catch { return false; } });
  }

  async handleStripeWebhook(rawBody: Buffer, signature?: string) {
    if (!this.validStripeSignature(rawBody, signature)) throw new ForbiddenException('Invalid webhook signature');
    const event = JSON.parse(rawBody.toString('utf8')) as { id: string; type: string; data: { object: StripeSession & StripeRefund } };
    if (!event.id || !event.type) throw new BadRequestException('Invalid webhook event');
    const session = event.data.object;
    if (event.type === 'refund.updated') {
      const requestId = session.metadata?.refund_request_id;
      if (requestId && session.status) {
        const state = ['succeeded','pending','failed','canceled'].includes(session.status) ? session.status : 'pending';
        const { error } = await this.supabase.client.rpc('record_deposit_refund_result', { p_request_id: requestId, p_state: state, p_provider_refund_id: session.id, p_provider_status: session.status, p_failure_reason: null, p_event_id: event.id });
        if (error) throw error;
      }
      return { received: true };
    }
    if (event.type === 'checkout.session.completed') {
      const orderId = session.metadata?.order_id;
      if (!orderId || session.client_reference_id !== orderId || session.currency?.toLowerCase() !== 'vnd') throw new BadRequestException('Checkout session association is invalid');
      const { data: stored, error } = await this.supabase.client.from('checkout_payment_sessions').select('order_id,session_id,amount,buyer_id').eq('order_id', orderId).maybeSingle();
      if (error) throw error;
      if (!stored || stored.session_id !== session.id || stored.buyer_id !== session.metadata?.buyer_id || Number(stored.amount) !== Number(session.amount_total)) throw new BadRequestException('Checkout amount, owner, or session does not match');
      if (!this.verifyPaymentResult(session.payment_status === 'paid', orderId, session)) return { received: true };
      await this.settleStripeDeposit({
        eventId: event.id,
        orderId,
        sessionId: session.id,
        amount: Number(stored.amount),
        currency: session.currency,
      });
    } else if (event.type === 'checkout.session.expired') {
      const orderId = session.metadata?.order_id;
      if (orderId) { const { data: stored, error: lookupError } = await this.supabase.client.from('checkout_payment_sessions').select('buyer_id,session_id').eq('order_id', orderId).maybeSingle(); if (lookupError) throw lookupError; if (stored?.session_id === session.id) { const { error } = await this.supabase.client.rpc('cancel_pending_checkout', { p_order_id: orderId, p_buyer_id: stored.buyer_id, p_event_id: event.id }); if (error) throw error; } }
    }
    return { received: true };
  }

  async completeLocalDemo(orderId: string, result: 'success' | 'cancel', user: RequestPrincipal) {
    this.enforceRateLimit(`local-payment:${user.userId}`);
    if (this.config.get<string>('NODE_ENV') === 'production' || this.config.get<boolean>('PAYMENT_SKIP_VERIFY') !== true) throw new NotFoundException('Local payment mode is disabled');
    const { data: order, error } = await this.supabase.client.from('orders').select('id,buyer_id,status').eq('id', orderId).eq('buyer_id', user.userId).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!order) throw new NotFoundException('Order not found');
    const { data: session, error: sessionError } = await this.supabase.client.from('checkout_payment_sessions').select('session_id,amount,provider').eq('order_id', orderId).eq('buyer_id', user.userId).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session || session.provider !== 'local') throw new BadRequestException('Local payment session not found');
    if (result === 'cancel') { const { data, error: cancelError } = await this.supabase.client.rpc('cancel_pending_checkout', { p_order_id: orderId, p_buyer_id: user.userId }); if (cancelError) throw cancelError; return data; }
    if (!this.verifyPaymentResult(false, orderId, { id: session.session_id, payment_status: 'unpaid' })) throw new ForbiddenException('Payment was not verified');
    const { data, error: settleError } = await this.supabase.client.rpc('settle_checkout_deposit', { p_event_id: `local:${session.session_id}`, p_order_id: orderId, p_session_id: session.session_id, p_amount: Number(session.amount), p_currency: 'vnd', p_demo: true });
    if (settleError) throw settleError;
    return data;
  }
}
