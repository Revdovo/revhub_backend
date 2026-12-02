import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import { productImageUrl } from '../common/supabase/product-image';
import type { CatalogQueryDto } from './catalog.dto';
import { isSellableByPhysicalSpecs } from './physical-specs';

const MODEL_COLUMNS = 'id,slug,name,name_en,brand,category,category_en,base_price,specs,description,description_en,highlight_reason,highlight_reason_en,model_year,is_new_arrival,is_best_seller,rating,reviews_count';
const MODEL_LIST_COLUMNS = 'id,slug,name,name_en,brand,category,category_en,base_price,specs,model_year,is_new_arrival,is_best_seller,rating,reviews_count,images:product_images(source_url,storage_path,sort_order),variants:product_variants(id,color,deleted_at,individual_vehicles(id,status,deleted_at))';
const isDisplayableColor = (value: unknown) => {
  const color = String(value ?? '').trim();
  return Boolean(color) && !/^(unknown|n\/?a|none|tbd|màu khác|không rõ|chưa xác định)$/i.test(color);
};

@Injectable()
export class CatalogRepository {
  constructor(private readonly supabase: SupabaseService) {}

  async checkoutConfig() {
    const { data, error } = await this.supabase.client.from('system_configs').select('key,value').in('key', ['min_deposit_amount', 'checkout_hold_minutes']);
    if (error) throw error;
    const config = Object.fromEntries((data ?? []).map((row) => [row.key, Number(row.value)]));
    const depositAmount = config.min_deposit_amount ?? 0;
    const checkoutHoldMinutes = config.checkout_hold_minutes ?? 30;
    if (!Number.isSafeInteger(depositAmount) || depositAmount <= 0 || !Number.isSafeInteger(checkoutHoldMinutes) || checkoutHoldMinutes <= 0) throw new ServiceUnavailableException('Checkout settings are unavailable');
    return { depositAmount, checkoutHoldMinutes };
  }

  async list(query: CatalogQueryDto) {
    let request = this.supabase.client.from('product_models').select(MODEL_LIST_COLUMNS, { count: 'exact' }).eq('is_active', true).is('deleted_at', null);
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
    const models = (data ?? []).map((model) => {
      const variants = (model.variants ?? []).filter((variant: any) => variant.deleted_at === null).map((variant: any) => {
        const available = (variant.individual_vehicles ?? []).filter((vehicle: any) => vehicle.status === 'AVAILABLE' && vehicle.deleted_at === null).length;
        return { id: variant.id, color: String(variant.color ?? '').trim(), available };
      }).filter((variant: any) => isDisplayableColor(variant.color) && variant.available > 0);
      return { ...model, variants, availability: { available: variants.reduce((sum: number, variant: any) => sum + variant.available, 0) } };
    }).filter((model) => (model.images ?? []).some((image) => image.source_url || image.storage_path) && model.variants.length > 0);
    return {
      data: models.map((model) => ({
        ...model,
        images: (model.images ?? []).map((image) => ({ ...image, source_url: productImageUrl(this.supabase, image) })),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: models.length,
    };
  }

  async detail(id: string) {
    const { data: model, error } = await this.supabase.client.from('product_models').select(MODEL_COLUMNS).eq('id', id).eq('is_active', true).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!model) throw new NotFoundException('Product not found');
    if (!isSellableByPhysicalSpecs(model.specs, model.category)) throw new NotFoundException('Product is discontinued until its specifications are updated');
    const [{ data: variants, error: variantsError }, { data: images, error: imagesError }] = await Promise.all([
      this.supabase.client.from('product_variants').select('id,sku,color,variant_data,individual_vehicles(id,status,deleted_at)').eq('product_model_id', id).is('deleted_at', null),
      this.supabase.client.from('product_images').select('id,variant_id,source_url,storage_path,alt_text,sort_order').eq('product_model_id', id).order('sort_order', { ascending: true }),
    ]);
    if (variantsError) throw variantsError;
    if (imagesError) throw imagesError;
    const variantIds = (variants ?? []).map((variant) => variant.id);
    let heldInventory = 0;
    if (variantIds.length) {
      const { count: held, error: holdError } = await this.supabase.client
        .from('vehicle_holds')
        .select('id,individual_vehicles!inner(variant_id)', { count: 'exact', head: true })
        .eq('status', 'ACTIVE')
        .gt('expires_at', new Date().toISOString())
        .in('individual_vehicles.variant_id', variantIds);
      if (holdError) throw holdError;
      heldInventory = held ?? 0;
    }
    const sellableVariants = (variants ?? []).map((variant: any) => ({
      ...variant,
      color: String(variant.color ?? '').trim(),
      available: (variant.individual_vehicles ?? []).filter((vehicle: any) => vehicle.status === 'AVAILABLE' && vehicle.deleted_at === null).length,
    })).filter((variant: any) => isDisplayableColor(variant.color) && variant.available > 0);
    const resolvedImages = (images ?? []).map((image) => ({ ...image, source_url: productImageUrl(this.supabase, image) }));
    if (!resolvedImages.some((image) => image.source_url) || !sellableVariants.length) throw new NotFoundException('Product not found');
    return {
      ...model,
      variants: sellableVariants.map(({ individual_vehicles, ...variant }: any) => variant),
      images: resolvedImages,
      availability: { available: sellableVariants.reduce((sum: number, variant: any) => sum + variant.available, 0), held: heldInventory },
    };
  }

  async reviews(modelId: string) {
    const { data, error } = await this.supabase.client
      .from('reviews')
      .select('id,rating_fuel,rating_comfort,comment,language,created_at,user:user_profiles(full_name)')
      .eq('product_model_id', modelId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    return (data ?? []).map((row: any) => {
      const profile = Array.isArray(row.user) ? row.user[0] : row.user;
      return {
        id: row.id,
        rating_fuel: row.rating_fuel,
        rating_comfort: row.rating_comfort,
        comment: row.comment,
        language: row.language,
        created_at: row.created_at,
        user_name: profile?.full_name ?? 'Khách hàng RevHub',
      };
    });
  }
}
