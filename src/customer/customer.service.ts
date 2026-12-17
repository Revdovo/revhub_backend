import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import { orderProductImageUrls } from '../common/supabase/product-image';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import type { CreateReviewDto } from './customer.dto';

@Injectable()
export class CustomerService {
  constructor(private readonly supabase: SupabaseService) {}

  async profile(principal: RequestPrincipal) {
    const { data, error } = await this.supabase.client.from('user_profiles').select('id,role,full_name,phone,department,created_at').eq('id', principal.userId).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!data) throw new NotFoundException('Profile not found');
    return data;
  }

  async updateProfile(input: { fullName?: string; phone?: string }, principal: RequestPrincipal) {
    const patch: Record<string, string> = {};
    if (input.fullName !== undefined) patch.full_name = input.fullName.trim();
    if (input.phone !== undefined) patch.phone = input.phone.trim();
    const { data, error } = await this.supabase.client.from('user_profiles').update(patch).eq('id', principal.userId).is('deleted_at', null).select('id,role,full_name,phone,department').single();
    if (error) throw error;
    return data;
  }

  async cart(principal: RequestPrincipal) {
    const { data, error } = await this.supabase.client.from('customer_cart_items').select('product_model_id,variant_id,product_variants!inner(color,product_model_id)').eq('user_id', principal.userId).order('updated_at');
    if (error) throw error;
    return data ?? [];
  }

  async putCart(modelId: string, variantId: string, principal: RequestPrincipal) {
    const { data: variant, error: variantError } = await this.supabase.client.from('product_variants').select('id,product_model_id').eq('id', variantId).eq('product_model_id', modelId).is('deleted_at', null).maybeSingle();
    if (variantError) throw variantError;
    if (!variant) throw new NotFoundException('Product variant not found');
    const { data, error } = await this.supabase.client.from('customer_cart_items').upsert({ user_id: principal.userId, product_model_id: modelId, variant_id: variantId }, { onConflict: 'user_id,product_model_id' }).select('product_model_id,variant_id').single();
    if (error) throw error;
    return data;
  }

  async deleteCart(modelId: string, principal: RequestPrincipal) {
    const { error } = await this.supabase.client.from('customer_cart_items').delete().eq('user_id', principal.userId).eq('product_model_id', modelId);
    if (error) throw error;
    return { removed: true };
  }

  async favorites(principal: RequestPrincipal) {
    const { data, error } = await this.supabase.client.from('customer_favorites').select('product_model_id').eq('user_id', principal.userId).order('created_at');
    if (error) throw error;
    return (data ?? []).map((item) => item.product_model_id);
  }

  async putFavorite(modelId: string, principal: RequestPrincipal) {
    const { data, error } = await this.supabase.client.from('product_models').select('id').eq('id', modelId).eq('is_active', true).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!data) throw new NotFoundException('Product not found');
    const { error: insertError } = await this.supabase.client.from('customer_favorites').upsert({ user_id: principal.userId, product_model_id: modelId }, { onConflict: 'user_id,product_model_id', ignoreDuplicates: true });
    if (insertError) throw insertError;
    return { productModelId: modelId, saved: true };
  }

  async deleteFavorite(modelId: string, principal: RequestPrincipal) {
    const { error } = await this.supabase.client.from('customer_favorites').delete().eq('user_id', principal.userId).eq('product_model_id', modelId);
    if (error) throw error;
    return { productModelId: modelId, saved: false };
  }

  async orders(principal: RequestPrincipal, page = 1, pageSize = 20) {
    const from = (page - 1) * pageSize;
    const { data, error, count } = await this.supabase.client.from('orders').select('id,buyer_id,order_code,status,total_amount,deposit_amount,checkout_snapshot,created_at,reviews(id),appointments(id,status,starts_at),order_items(id,vehicle_id,product_id,product_name_snapshot,variant_snapshot,quantity,base_price,tax_amount,fees_snapshot,total_amount,vehicle:individual_vehicles(vin,vehicle_holds(id,status,expires_at),product_variants(color,product_model_id,product_models(id,name,product_images(source_url,storage_path,sort_order)))),product:product_models(id,name,product_images(source_url,storage_path,sort_order)))', { count: 'exact' }).eq('buyer_id', principal.userId).is('deleted_at', null).order('created_at', { ascending: false }).range(from, from + pageSize - 1);
    if (error) throw error;
    return { data: (data ?? []).map((order) => orderProductImageUrls(this.supabase, order as never)), page, pageSize, total: count ?? 0 };
  }

  async order(orderId: string, principal: RequestPrincipal) {
    const { data, error } = await this.supabase.client.from('orders').select('id,buyer_id,order_code,status,total_amount,deposit_amount,checkout_snapshot,created_at,reviews(id),appointments(id,status,starts_at),deposit_refund_requests(id,status,reason,failure_reason,created_at,reviewed_at),order_items(id,vehicle_id,product_id,product_name_snapshot,variant_snapshot,quantity,base_price,tax_amount,fees_snapshot,total_amount,vehicle:individual_vehicles(vin,vehicle_holds(id,status,expires_at),product_variants(color,product_model_id,product_models(id,name,product_images(source_url,storage_path,sort_order)))),product:product_models(id,name,product_images(source_url,storage_path,sort_order))),order_status_history(id,old_status,new_status,reason,created_at)').eq('id', orderId).eq('buyer_id', principal.userId).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!data) throw new NotFoundException('Order not found');
    return orderProductImageUrls(this.supabase, data as never);
  }

  async createReview(input: CreateReviewDto, principal: RequestPrincipal) {
    const { data: model, error: modelError } = await this.supabase.client.from('product_models').select('id').eq('id', input.productModelId).eq('is_active', true).is('deleted_at', null).maybeSingle();
    if (modelError) throw modelError;
    if (!model) throw new NotFoundException('Product not found');
    if (!input.orderId) {
      throw new BadRequestException('A completed order is required to submit a review');
    }
    const { data: order, error: orderError } = await this.supabase.client.from('orders')
      .select('id,status,order_items!inner(product_id,vehicle:individual_vehicles(product_variants(product_model_id)))')
      .eq('id', input.orderId).eq('buyer_id', principal.userId).is('deleted_at', null).maybeSingle();
    if (orderError) throw orderError;
    if (!order) throw new NotFoundException('Completed order not found');
    if (order.status !== 'COMPLETED') throw new BadRequestException('A review can only be submitted for a completed order');
    const matchesProduct = (order.order_items ?? []).some((rawItem) => {
      const item = rawItem as {
        product_id?: string | null;
        vehicle?:
          | { product_variants?: { product_model_id?: string } | Array<{ product_model_id?: string }> | null }
          | Array<{ product_variants?: { product_model_id?: string } | Array<{ product_model_id?: string }> | null }>
          | null;
      };
      const vehicle = Array.isArray(item.vehicle) ? item.vehicle[0] : item.vehicle;
      const variant = Array.isArray(vehicle?.product_variants) ? vehicle?.product_variants[0] : vehicle?.product_variants;
      return item.product_id === input.productModelId || variant?.product_model_id === input.productModelId;
    });
    if (!matchesProduct) {
      throw new BadRequestException('The reviewed product is not part of this order');
    }
    const { data: existingReview, error: reviewError } = await this.supabase.client.from('reviews')
      .select('id').eq('order_id', input.orderId).maybeSingle();
    if (reviewError) throw reviewError;
    if (existingReview) throw new ConflictException('This order already has a review');
    const { data, error } = await this.supabase.client.from('reviews').insert({
      product_model_id: input.productModelId,
      user_id: principal.userId,
      order_id: input.orderId,
      rating_fuel: input.ratingFuel ?? input.rating ?? 5,
      rating_comfort: input.ratingComfort ?? input.rating ?? 5,
      comment: input.comment?.trim() ?? '',
      language: input.language ?? 'vi',
    }).select('id,product_model_id,rating_fuel,rating_comfort,comment,language,created_at').single();
    if (error?.code === '23505') throw new ConflictException('This order already has a review');
    if (error) throw error;
    return data;
  }
}
