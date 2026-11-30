import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { RequestPrincipal } from '../common/auth/auth.policy';
@Injectable()
export class AnalyticsService {
  constructor(private readonly supabase:SupabaseService) {}
  async sales(user:RequestPrincipal,days:number,sellerId?:string) {
    const {data,error}=await this.supabase.client.rpc('sales_analytics',{p_actor_id:user.userId,p_window_days:days,p_seller_id:sellerId??null});
    if(error) throw error;
    return data;
  }
}
