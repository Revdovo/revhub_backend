import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { RequestPrincipal } from '../common/auth/auth.policy';

type StripeSession = { id: string; url?: string; expires_at?: number; payment_status?: string; amount_total?: number; currency?: string; metadata?: Record<string, string>; client_reference_id?: string };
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
    if (claim.reused && attempt.session_id && attempt.checkout_url) return { url: attempt.checkout_url, sessionId: attempt.session_id, mode: attempt.provider };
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

  // TODO(payment-verify): replace this single demo bypass with authoritative Stripe payment verification.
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
      const { error: settleError } = await this.supabase.client.rpc('settle_checkout_deposit', { p_event_id: event.id, p_order_id: orderId, p_session_id: session.id, p_amount: Number(stored.amount), p_currency: session.currency, p_demo: false });
      if (settleError) throw settleError;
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
