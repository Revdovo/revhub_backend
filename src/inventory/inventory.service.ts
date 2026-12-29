import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { InventoryQueryDto } from './inventory.dto';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { InventoryRepository } from './inventory.repository';

@Injectable()
export class InventoryService {
  constructor(private readonly repository: InventoryRepository, private readonly supabase: SupabaseService) {}
  async list(query: InventoryQueryDto) {
    const { error } = await this.supabase.client.rpc('expire_holds');
    if (error) throw error;
    return this.repository.list(query);
  }
  async byVin(vin: string) {
    const result = await this.repository.byVin(vin);
    if (!result) throw new NotFoundException('Vehicle not found');
    return result;
  }
  async createHold(vehicleId: string, principal: RequestPrincipal, input: { customerName: string; customerPhone: string; durationHours?: number; reason?: string }) {
    const { data, error } = await this.supabase.client.rpc('hold_vehicle_for_customer', {
      p_vehicle_id: vehicleId,
      p_holder_id: principal.userId,
      p_duration: input.durationHours !== undefined ? `${input.durationHours} hours` : null,
      p_reason: input.reason ?? null,
      p_customer_name: input.customerName,
      p_customer_phone: input.customerPhone,
    }).single();
    if (error) throw error;
    return data;
  }
  async holdById(holdId: string, principal: RequestPrincipal) {
    const { error: expireError } = await this.supabase.client.rpc('expire_holds');
    if (expireError) throw expireError;
    const { data, error } = await this.supabase.client.from('vehicle_holds')
      .select('id,vehicle_id,holder_id,reason,customer_name,customer_phone,deposit_amount,payment_code,payment_expires_at,deposit_received_at,expires_at,status,created_at,released_at,vehicle:individual_vehicles!inner(id,vin,status,product_variants!inner(color,product_models!inner(name,brand)))')
      .eq('id', holdId).maybeSingle();
    if (error) throw error;
    if (!data) throw new NotFoundException('Hold not found');
    if (principal.role !== 'ADMIN' && data.holder_id !== principal.userId) throw new ForbiddenException('Not assigned to this hold');
    const { data: seller, error: sellerError } = await this.supabase.client.from('user_profiles').select('id,full_name,phone').eq('id', data.holder_id).maybeSingle();
    if (sellerError) throw sellerError;
    return { ...data, seller };
  }
  async extendHold(holdId: string, principal: RequestPrincipal, additionalHours: number) {
    const { data, error } = await this.supabase.client.rpc('extend_hold', { p_hold_id: holdId, p_actor_id: principal.userId, p_additional_hours: additionalHours }).single();
    if (error) throw error;
    return data;
  }
  async convertHoldToOrder(holdId: string, principal: RequestPrincipal, input: { province?: string; paperworkPackage?: 'SELF' | 'FULL'; identityNumber?: string }) {
    const { data, error } = await this.supabase.client.rpc('convert_hold_to_order', {
      p_hold_id: holdId,
      p_actor_id: principal.userId,
      p_province: input.province ?? 'TP. Hồ Chí Minh',
      p_paperwork_package: input.paperworkPackage ?? 'SELF',
      p_identity_number: input.identityNumber ?? '',
    }).single();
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
  async listHolds(query: { page: number; pageSize: number; status: string; sellerId?: string }, principal: RequestPrincipal) {
    const { error: expireError } = await this.supabase.client.rpc('expire_holds');
    if (expireError) throw expireError;
    let request = this.supabase.client.from('vehicle_holds').select('id,vehicle_id,holder_id,reason,customer_name,customer_phone,deposit_amount,deposit_received_at,expires_at,status,created_at,vehicle:individual_vehicles!inner(vin,status,product_variants!inner(color,product_models!inner(name,brand)))', { count: 'exact' }).eq('status', query.status);
    if (principal.role !== 'ADMIN') request = request.eq('holder_id', principal.userId);
    else if (query.sellerId) request = request.eq('holder_id', query.sellerId);
    const from = (query.page - 1) * query.pageSize;
    const { data, error, count } = await request.order('created_at', { ascending: false }).range(from, from + query.pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page: query.page, pageSize: query.pageSize, total: count ?? 0 };
  }
}
