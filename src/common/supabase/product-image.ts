import type { SupabaseService } from './supabase.service';

const PRODUCT_IMAGE_BUCKET = 'product-images';

type ProductImageRecord = {
  source_url?: string | null;
  storage_path?: string | null;
};

type ProductWithImages = {
  product_images?: ProductImageRecord[] | null;
};

type OrderWithProductImages = {
  order_items?: Array<{
    product?: ProductWithImages | ProductWithImages[] | null;
    vehicle?: {
      product_variants?: {
        product_models?: ProductWithImages | ProductWithImages[] | null;
      } | Array<{ product_models?: ProductWithImages | ProductWithImages[] | null }> | null;
    } | null;
  } | null> | null;
};

export function productImageUrl(
  supabase: SupabaseService,
  image: { source_url?: string | null; storage_path?: string | null },
): string | null {
  if (image.source_url) return image.source_url;
  if (!image.storage_path) return null;
  return supabase.client.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(image.storage_path).data.publicUrl;
}

export function orderProductImageUrls<T extends OrderWithProductImages>(
  supabase: SupabaseService,
  order: T,
) {
  const resolveProduct = (product: ProductWithImages) => ({
    ...product,
    product_images: (product.product_images ?? []).map((image) => ({
      ...image,
      source_url: productImageUrl(supabase, image),
    })),
  });

  return {
    ...order,
    order_items: order.order_items?.map((item) => {
      if (!item?.product) return item;
      return {
        ...item,
        product: Array.isArray(item.product)
          ? item.product.map(resolveProduct)
          : resolveProduct(item.product),
      };
    }).map((item) => {
      if (!item?.vehicle?.product_variants) return item;
      const resolveVariant = (variant: NonNullable<typeof item.vehicle>['product_variants']) => {
        if (!variant || Array.isArray(variant)) return variant;
        const models = variant.product_models;
        return { ...variant, product_models: Array.isArray(models) ? models.map(resolveProduct) : models ? resolveProduct(models) : models };
      };
      return { ...item, vehicle: { ...item.vehicle, product_variants: Array.isArray(item.vehicle.product_variants) ? item.vehicle.product_variants.map(resolveVariant) : resolveVariant(item.vehicle.product_variants) } };
    }),
  };
}
