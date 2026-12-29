import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import { orderProductImageUrls } from '../common/supabase/product-image';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { PaymentsService } from '../payments/payments.service';
import { isSellableByPhysicalSpecs } from '../catalog/physical-specs';
import { getProvinceFeeZone } from './vietnam-provinces';

@Injectable()
export class OrdersService {
  constructor(private readonly supabase: SupabaseService, private readonly payments: PaymentsService) {}
  async staffOrder(orderId: string) {
    const { data, error } = await this.supabase.client.from('orders').select('id,buyer_id,assigned_seller_id,status').eq('id', orderId).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!data) throw new NotFoundException('Order not found');
    return data;
  }
  async listStaffOrders(user: RequestPrincipal, page: number, pageSize: number) {
    let query = this.supabase.client.from('orders').select('id,buyer_id,assigned_seller_id,order_code,status,total_amount,deposit_amount,checkout_snapshot,created_at,appointments(id,status,starts_at),deposit_refund_requests(id,status,reason,failure_reason,created_at),order_items(id,vehicle_id,product_id,product_name_snapshot,variant_snapshot,base_price,fees_snapshot,total_amount,vehicle:individual_vehicles(vin,product_variants(color,product_model_id,product_models(id,name,product_images(source_url,storage_path,sort_order)))),product:product_models(id,name,product_images(source_url,storage_path,sort_order)))', { count: 'exact' }).is('deleted_at', null);
    if (user.role !== 'ADMIN') query = query.eq('assigned_seller_id', user.userId);
    const from = (page - 1) * pageSize;
    const { data, error, count } = await query.order('created_at', { ascending: false }).range(from, from + pageSize - 1);
    if (error) throw error;
    return { data: (data ?? []).map((order) => orderProductImageUrls(this.supabase, order as never)), page, pageSize, total: count ?? 0 };
  }
  async staffOrderDetail(orderId: string, user: RequestPrincipal) {
    const { data, error } = await this.supabase.client.from('orders').select('id,buyer_id,assigned_seller_id,order_code,status,total_amount,deposit_amount,checkout_snapshot,created_at,appointments(id,status,starts_at),deposit_refund_requests(id,status,reason,failure_reason,created_at),order_items(id,vehicle_id,product_id,product_name_snapshot,variant_snapshot,base_price,tax_amount,fees_snapshot,total_amount,vehicle:individual_vehicles(vin,product_variants(color,product_model_id,product_models(id,name,product_images(source_url,storage_path,sort_order)))),product:product_models(id,name,product_images(source_url,storage_path,sort_order))),order_status_history(id,old_status,new_status,reason,created_at)').eq('id', orderId).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!data || (user.role !== 'ADMIN' && data.assigned_seller_id !== user.userId)) throw new NotFoundException('Order not found');
    return orderProductImageUrls(this.supabase, data as never);
  }
  async transition(orderId: string, newStatus: string, reason: string | undefined, user: RequestPrincipal) {
    const order = await this.staffOrder(orderId);
    if (user.role !== 'ADMIN' && order.assigned_seller_id !== user.userId) {
      const error = new Error('Seller is not assigned to this order'); Object.assign(error, { code: '42501' }); throw error;
    }
    if ((order.status === 'PENDING' && newStatus === 'DEPOSITED') || (order.status === 'DEPOSITED' && newStatus === 'DOCS_PROCESSING')) {
      throw new BadRequestException('Payment lifecycle statuses can only be advanced by verified payment operations');
    }
    if (order.status === 'PENDING' && newStatus === 'CANCELLED') {
      const canCancel = await this.payments.expireStripeSessionForOrder(orderId);
      if (!canCancel) throw new BadRequestException('Payment is already completing; refresh the order status');
    }
    if (newStatus === 'CANCELLED' && order.status !== 'PENDING') {
      throw new BadRequestException('Paid orders require a separate verified refund workflow');
    }
    const { data, error } = await this.supabase.client.rpc('transition_order', { p_order_id: orderId, p_new_status: newStatus, p_actor_id: user.userId, p_reason: reason ?? null }).single();
    if (error) throw error;
    return data;
  }
  async checkout(variantId: string, idempotencyKey: string, checkout: Record<string, string | undefined>, user: RequestPrincipal) {
    const deposit = await this.depositAmount();
    const { data: variant, error: variantError } = await this.supabase.client.from('product_variants').select('color,product_models!inner(base_price,is_active,deleted_at,specs,category,product_images(id,source_url,storage_path))').eq('id', variantId).is('deleted_at', null).maybeSingle();
    if (variantError) throw variantError;
    const model = Array.isArray(variant?.product_models) ? variant.product_models[0] : variant?.product_models;
    if (!model || !model.is_active || model.deleted_at) throw new NotFoundException('Product is not available for checkout');
    const color = String(variant?.color ?? '').trim();
    const hasImage = (model.product_images ?? []).some((image: { source_url?: string | null; storage_path?: string | null }) => Boolean(image.source_url || image.storage_path));
    if (!hasImage || !color || /^(unknown|n\/?a|none|tbd|màu khác|không rõ|chưa xác định)$/i.test(color) || !isSellableByPhysicalSpecs(model.specs, model.category)) throw new NotFoundException('Product variant is not available for checkout');
    const basePrice = Number(model.base_price);
    const { isZoneOne, isHighRegistrationArea } = getProvinceFeeZone(checkout.province ?? '');
    const registration = Math.round(basePrice * (isHighRegistrationArea ? 0.05 : 0.02));
    const licensePlate = isZoneOne ? (basePrice > 40_000_000 ? 4_000_000 : basePrice > 15_000_000 ? 2_000_000 : 1_000_000) : 150_000;
    const fees = { registration, licensePlate, insurance: 66_000, service: checkout.paperworkPackage === 'FULL' ? 1_500_000 : 0, delivery: 0 };
    if (deposit > basePrice + Object.values(fees).reduce((sum, fee) => sum + fee, 0)) throw new BadRequestException('Configured deposit exceeds the order total');
    const { data, error } = await this.supabase.client.rpc('create_order', {
      p_buyer_id: user.userId,
      p_variant_id: variantId,
      p_idempotency_key: idempotencyKey,
      p_fees_snapshot: fees,
      p_checkout_snapshot: checkout,
      p_deposit_amount: deposit,
    }).single();
    if (error) throw error;
    const orderData = data as { id: string; [key: string]: unknown };
    try {
      const payment = await this.payments.createCheckoutSession(orderData.id, user);
      return { ...orderData, paymentUrl: payment.url, paymentMode: payment.mode };
    } catch (paymentError) {
      // Provider errors can be ambiguous; leave the pending attempt resumable with its stable provider key.
      const { data: attempt, error: attemptError } = await this.supabase.client.from('checkout_session_attempts').select('id').eq('order_id', orderData.id).in('status', ['CREATING','READY']).maybeSingle();
      if (attemptError) throw attemptError;
      if (!attempt) await this.supabase.client.rpc('cancel_pending_checkout', { p_order_id: orderData.id, p_buyer_id: user.userId });
      throw paymentError;
    }
  }

  private async depositAmount() {
    const { data, error } = await this.supabase.client.from('system_configs').select('value').eq('key', 'min_deposit_amount').maybeSingle();
    if (error) throw error;
    const amount = Number(data?.value ?? 0);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Deposit configuration is invalid');
    return amount;
  }

  async cancelPending(orderId: string, user: RequestPrincipal) {
    const { data: ownedOrder, error: ownerError } = await this.supabase.client.from('orders').select('id').eq('id', orderId).eq('buyer_id', user.userId).is('deleted_at', null).maybeSingle();
    if (ownerError) throw ownerError;
    if (!ownedOrder) throw new NotFoundException('Order not found');
    const canCancel = await this.payments.expireStripeSessionForOrder(orderId);
    if (!canCancel) throw new BadRequestException('Payment is already completing; refresh the order status');
    const { data, error } = await this.supabase.client.rpc('cancel_pending_checkout', { p_order_id: orderId, p_buyer_id: user.userId });
    if (error) throw error;
    return data;
  }

  async scheduleAppointment(orderId: string, startsAt: string, user: RequestPrincipal) {
    const timestamp = new Date(startsAt);
    if (Number.isNaN(timestamp.valueOf())) throw new BadRequestException('Appointment date is invalid');
    const { data, error } = await this.supabase.client.rpc('schedule_order_appointment', { p_order_id: orderId, p_buyer_id: user.userId, p_starts_at: timestamp.toISOString() });
    if (error) throw error;
    return data;
  }

  async staffScheduleAppointment(orderId: string, startsAt: string, user: RequestPrincipal) {
    const timestamp = new Date(startsAt);
    if (Number.isNaN(timestamp.valueOf())) throw new BadRequestException('Appointment date is invalid');
    const order = await this.staffOrder(orderId);
    if (user.role !== 'ADMIN' && order.assigned_seller_id !== user.userId) {
      throw new NotFoundException('Order not found');
    }
    const { data, error } = await this.supabase.client.rpc('schedule_order_appointment', { p_order_id: orderId, p_buyer_id: order.buyer_id, p_starts_at: timestamp.toISOString() });
    if (error) throw error;
    return data;
  }

  async recordDealerBalance(orderId: string, idempotencyKey: string, user: RequestPrincipal) {
    const { data: order, error: orderError } = await this.supabase.client.from('orders').select('id,assigned_seller_id').eq('id', orderId).is('deleted_at', null).maybeSingle();
    if (orderError) throw orderError;
    if (!order || (user.role !== 'ADMIN' && order.assigned_seller_id !== user.userId)) throw new NotFoundException('Order not found');
    const { data, error } = await this.supabase.client.rpc('record_dealer_balance', { p_order_id: orderId, p_actor_id: user.userId, p_idempotency_key: `dealer:${orderId}:${idempotencyKey}` });
    if (error) throw error;
    return data;
  }
}
