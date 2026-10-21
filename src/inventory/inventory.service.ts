import { Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { InventoryQueryDto } from './inventory.dto';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { InventoryRepository } from './inventory.repository';

@Injectable()
export class InventoryService {
  constructor(private readonly repository: InventoryRepository, private readonly supabase: SupabaseService) {}
  list(query: InventoryQueryDto) { return this.repository.list(query); }
  async byVin(vin: string) {
    const result = await this.repository.byVin(vin);
    if (!result) throw new NotFoundException('Vehicle not found');
    return result;
  }
  async createHold(vehicleId: string, principal: RequestPrincipal, reason?: string) {
    const { data, error } = await this.supabase.client.rpc('hold_vehicle', { p_vehicle_id: vehicleId, p_holder_id: principal.userId, p_duration: null, p_reason: reason ?? null }).single();
    if (error) throw error;
    return data;
  }
  async releaseHold(holdId: string, principal: RequestPrincipal) {
    const { data: hold, error: lookupError } = await this.supabase.client.from('vehicle_holds').select('id,holder_id,status').eq('id', holdId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!hold) throw new NotFoundException('Hold not found');
    if (principal.role !== 'ADMIN' && hold.holder_id !== principal.userId) {
      const error = new Error('Not assigned'); Object.assign(error, { code: '42501' }); throw error;
    }
    const { data, error } = await this.supabase.client.rpc('release_hold', { p_hold_id: holdId }).single();
    if (error) throw error;
    return data;
  }
  async listHolds(query: { page: number; pageSize: number; status: string }, principal: RequestPrincipal) {
    let request = this.supabase.client.from('vehicle_holds').select('id,vehicle_id,holder_id,reason,expires_at,status,created_at,individual_vehicles!inner(vin,status,product_variants!inner(color,product_models!inner(name,brand)))', { count: 'exact' }).eq('status', query.status);
    if (principal.role !== 'ADMIN') request = request.eq('holder_id', principal.userId);
    const from = (query.page - 1) * query.pageSize;
    const { data, error, count } = await request.order('created_at', { ascending: false }).range(from, from + query.pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page: query.page, pageSize: query.pageSize, total: count ?? 0 };
  }
}
