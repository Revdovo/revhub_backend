import { Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { CatalogQueryDto } from './catalog.dto';

const MODEL_COLUMNS = 'id,slug,name,name_en,brand,category,category_en,base_price,specs,description,description_en,highlight_reason,highlight_reason_en,model_year,is_new_arrival,is_best_seller,rating,reviews_count';

@Injectable()
export class CatalogRepository {
  constructor(private readonly supabase: SupabaseService) {}

  async list(query: CatalogQueryDto) {
    let request = this.supabase.client.from('product_models').select(MODEL_COLUMNS, { count: 'exact' }).eq('is_active', true).is('deleted_at', null);
    if (query.brand) request = request.eq('brand', query.brand);
    if (query.category) request = request.eq('category', query.category);
    if (query.minPrice !== undefined) request = request.gte('base_price', query.minPrice);
    if (query.maxPrice !== undefined) request = request.lte('base_price', query.maxPrice);
    if (query.q) request = request.or(`name.ilike.%${query.q}%,name_en.ilike.%${query.q}%,slug.ilike.%${query.q}%`);
    const sort = query.sort ?? 'name_asc';
    const column = sort.startsWith('price') ? 'base_price' : sort === 'rating_desc' ? 'rating' : 'name';
    const ascending = sort === 'price_asc' || sort === 'name_asc';
    const from = (query.page - 1) * query.pageSize;
    const { data, error, count } = await request.order(column, { ascending }).range(from, from + query.pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page: query.page, pageSize: query.pageSize, total: count ?? 0 };
  }

  async detail(id: string) {
    const { data: model, error } = await this.supabase.client.from('product_models').select(MODEL_COLUMNS).eq('id', id).eq('is_active', true).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!model) throw new NotFoundException('Product not found');
    const [{ data: variants, error: variantsError }, { data: images, error: imagesError }] = await Promise.all([
      this.supabase.client.from('product_variants').select('id,sku,color,variant_data').eq('product_model_id', id).is('deleted_at', null),
      this.supabase.client.from('product_images').select('id,variant_id,source_url,storage_path,alt_text,sort_order').eq('product_model_id', id).order('sort_order', { ascending: true }),
    ]);
    if (variantsError) throw variantsError;
    if (imagesError) throw imagesError;
    const variantIds = (variants ?? []).map((variant) => variant.id);
    let availableInventory = 0;
    let heldInventory = 0;
    if (variantIds.length) {
      const [{ count: available, error: stockError }, { count: held, error: holdError }] = await Promise.all([
        this.supabase.client.from('individual_vehicles').select('id', { count: 'exact', head: true }).in('variant_id', variantIds).eq('status', 'AVAILABLE').is('deleted_at', null),
        this.supabase.client.from('vehicle_holds').select('id,individual_vehicles!inner(variant_id)', { count: 'exact', head: true }).eq('status', 'ACTIVE').gt('expires_at', new Date().toISOString()).in('individual_vehicles.variant_id', variantIds),
      ]);
      if (stockError) throw stockError;
      if (holdError) throw holdError;
      availableInventory = available ?? 0;
      heldInventory = held ?? 0;
    }
    return { ...model, variants: variants ?? [], images: images ?? [], availability: { available: availableInventory, held: heldInventory } };
  }

  async reviews(modelId: string) {
    const { data, error } = await this.supabase.client.from('reviews').select('id,rating_fuel,rating_comfort,comment,language,created_at').eq('product_model_id', modelId).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return data ?? [];
  }
}

