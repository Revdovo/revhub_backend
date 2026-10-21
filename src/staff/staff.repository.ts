import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { RequestPrincipal } from '../common/auth/auth.policy';

const CONFIG_KEYS = ['seller_hold_hours', 'checkout_hold_minutes', 'min_deposit_amount', 'avg_gas_price_per_liter'];
@Injectable()
export class StaffRepository {
  constructor(private readonly supabase: SupabaseService) {}

  async leads(user: RequestPrincipal, page: number, pageSize: number) {
    let query = this.supabase.client.from('leads').select('id,customer_id,owner_seller_id,name,phone,status,notes,created_at,updated_at', { count: 'exact' });
    if (user.role !== 'ADMIN') query = query.eq('owner_seller_id', user.userId);
    const from = (page - 1) * pageSize;
    const { data, error, count } = await query.order('updated_at', { ascending: false }).range(from, from + pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page, pageSize, total: count ?? 0 };
  }

  async tasks(user: RequestPrincipal, page: number, pageSize: number) {
    let query = this.supabase.client.from('follow_up_tasks').select('id,lead_id,owner_seller_id,description,due_at,status,attempts,last_outcome,created_at,updated_at', { count: 'exact' });
    if (user.role !== 'ADMIN') query = query.eq('owner_seller_id', user.userId);
    const from = (page - 1) * pageSize;
    const { data, error, count } = await query.order('due_at', { ascending: true }).range(from, from + pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page, pageSize, total: count ?? 0 };
  }

  async approvals(user: RequestPrincipal, page: number, pageSize: number) {
    let query = this.supabase.client.from('approvals').select('id,seller_id,decided_by,lead_id,vehicle_id,approval_type,requested_value,reason,status,expires_at,decision_reason,created_at,updated_at', { count: 'exact' });
    if (user.role !== 'ADMIN') query = query.eq('seller_id', user.userId);
    const from = (page - 1) * pageSize;
    const { data, error, count } = await query.order('created_at', { ascending: false }).range(from, from + pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page, pageSize, total: count ?? 0 };
  }

  async settings() {
    const { data, error } = await this.supabase.client.from('system_configs').select('key,value,description,updated_at').in('key', CONFIG_KEYS).order('key');
    if (error) throw error;
    return data ?? [];
  }

  async audit(page: number, pageSize: number) {
    const from = (page - 1) * pageSize;
    const { data, error, count } = await this.supabase.client.from('audit_logs').select('id,actor_id,action,entity,entity_id,created_at', { count: 'exact' }).order('created_at', { ascending: false }).range(from, from + pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page, pageSize, total: count ?? 0 };
  }
}
