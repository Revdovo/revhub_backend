import { Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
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

  async orders(principal: RequestPrincipal, page = 1, pageSize = 20) {
    const from = (page - 1) * pageSize;
    const { data, error, count } = await this.supabase.client.from('orders').select('id,order_code,status,total_amount,deposit_amount,created_at', { count: 'exact' }).eq('buyer_id', principal.userId).is('deleted_at', null).order('created_at', { ascending: false }).range(from, from + pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page, pageSize, total: count ?? 0 };
  }

  async order(orderId: string, principal: RequestPrincipal) {
    const { data, error } = await this.supabase.client.from('orders').select('id,order_code,status,total_amount,deposit_amount,created_at,order_items(id,vehicle_id,product_id,product_name_snapshot,variant_snapshot,quantity,base_price,tax_amount,total_amount),order_status_history(id,old_status,new_status,reason,created_at)').eq('id', orderId).eq('buyer_id', principal.userId).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!data) throw new NotFoundException('Order not found');
    return data;
  }

  async createReview(input: CreateReviewDto, principal: RequestPrincipal) {
    const { data: model, error: modelError } = await this.supabase.client.from('product_models').select('id').eq('id', input.productModelId).eq('is_active', true).is('deleted_at', null).maybeSingle();
    if (modelError) throw modelError;
    if (!model) throw new NotFoundException('Product not found');
    const { data, error } = await this.supabase.client.from('reviews').insert({
      product_model_id: input.productModelId,
      user_id: principal.userId,
      rating_fuel: input.rating,
      rating_comfort: input.rating,
      comment: input.comment?.trim() ?? '',
      language: input.language ?? 'vi',
    }).select('id,product_model_id,rating_fuel,rating_comfort,comment,language,created_at').single();
    if (error) throw error;
    return data;
  }
}

