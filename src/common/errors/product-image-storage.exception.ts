import { ServiceUnavailableException } from '@nestjs/common';

export class ProductImageStorageNotConfiguredException extends ServiceUnavailableException {
  constructor() {
    super('Supabase Storage bucket "product-images" was not found. The public.product_images table stores metadata only; create the bucket in the same Supabase project used by the backend, then retry.');
  }
}
