import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { InventoryQueryDto } from './inventory.dto';

const VEHICLE_COLUMNS = 'id,vin,status,created_at,product_variants!inner(id,color,sku,variant_data,product_models!inner(id,name,brand,category,base_price,is_active,deleted_at)),vehicle_holds(id,customer_name,customer_phone,expires_at,deposit_received_at,status)';
@Injectable()
export class InventoryRepository {
  constructor(private readonly supabase: SupabaseService) {}

  async list(query: InventoryQueryDto) {
    let request = this.supabase.client.from('individual_vehicles').select(VEHICLE_COLUMNS, { count: 'exact' }).is('deleted_at', null).is('product_variants.deleted_at', null).eq('product_variants.product_models.is_active', true).is('product_variants.product_models.deleted_at', null);
    if (query.modelId) request = request.eq('product_variants.product_model_id', query.modelId);
    if (query.q) {
      const term = query.q.trim();
      if (term) {
        const escaped = term.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const pattern = `"%${escaped}%"`;
        const { data: models, error: modelError } = await this.supabase.client
          .from('product_models')
          .select('id')
          .or(`name.ilike.${pattern},brand.ilike.${pattern}`)
          .eq('is_active', true)
          .is('deleted_at', null);
        if (modelError) throw modelError;

        const modelIds = (models ?? []).map((item) => item.id);
        let variantIds: string[] = [];
        if (modelIds.length) {
          const { data: variants, error: variantError } = await this.supabase.client
            .from('product_variants')
            .select('id')
            .in('product_model_id', modelIds)
            .is('deleted_at', null);
          if (variantError) throw variantError;
          variantIds = (variants ?? []).map((item) => item.id);
        }

        const conditions = [`vin.ilike."${escaped}%"`];
        if (variantIds.length) conditions.push(`variant_id.in.(${variantIds.join(',')})`);
        request = request.or(conditions.join(','));
      }
    }
    if (query.category) request = request.eq('product_variants.product_models.category', query.category);
    if (query.status) request = request.eq('status', query.status);
    const from = (query.page - 1) * query.pageSize;
    const { data, error, count } = await request.order('created_at', { ascending: false }).range(from, from + query.pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page: query.page, pageSize: query.pageSize, total: count ?? 0 };
  }

  async byVin(vin: string) {
    const { data, error } = await this.supabase.client.from('individual_vehicles').select(VEHICLE_COLUMNS).eq('vin', vin.trim().toUpperCase()).is('deleted_at', null).is('product_variants.deleted_at', null).eq('product_variants.product_models.is_active', true).is('product_variants.product_models.deleted_at', null).maybeSingle();
    if (error) throw error;
    return data;
  }
}

