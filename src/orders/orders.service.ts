import { Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { RequestPrincipal } from '../common/auth/auth.policy';

@Injectable()
export class OrdersService {
  constructor(private readonly supabase: SupabaseService) {}
  async staffOrder(orderId: string) {
    const { data, error } = await this.supabase.client.from('orders').select('id,buyer_id,assigned_seller_id,status').eq('id', orderId).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!data) throw new NotFoundException('Order not found');
    return data;
  }
  async transition(orderId: string, newStatus: string, reason: string | undefined, user: RequestPrincipal) {
    const order = await this.staffOrder(orderId);
    if (user.role !== 'ADMIN' && order.assigned_seller_id !== user.userId) {
      const error = new Error('Seller is not assigned to this order'); Object.assign(error, { code: '42501' }); throw error;
    }
    const { data, error } = await this.supabase.client.rpc('transition_order', { p_order_id: orderId, p_new_status: newStatus, p_actor_id: user.userId, p_reason: reason ?? null }).single();
    if (error) throw error;
    return data;
  }
  async checkout(variantId: string, idempotencyKey: string, user: RequestPrincipal) {
    const { data, error } = await this.supabase.client.rpc('create_order', {
      p_buyer_id: user.userId,
      p_variant_id: variantId,
      p_idempotency_key: idempotencyKey,
      p_fees_snapshot: {},
      p_checkout_snapshot: {},
      p_deposit_amount: 0,
    }).single();
    if (error) throw error;
    return data;
  }
}
