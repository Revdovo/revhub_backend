import { BadRequestException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SupabaseService } from '../common/supabase/supabase.service';
import { productImageUrl } from '../common/supabase/product-image';
import { ProductImageStorageNotConfiguredException } from '../common/errors/product-image-storage.exception';
import { missingPhysicalSpecs } from '../catalog/physical-specs';
import type { RequestPrincipal } from '../common/auth/auth.policy';

const CONFIG_KEYS = ['seller_hold_hours', 'checkout_hold_minutes', 'min_deposit_amount', 'avg_gas_price_per_liter'];
const PRODUCT_IMAGE_BUCKET = 'product-images';
type ProductImageUpload = { buffer: Buffer; contentType: string; extension: string };

function isMissingProductImageBucket(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const storageError = error as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown };
  const notFound = storageError.status === 404 || storageError.statusCode === '404';
  const bucketMissing = storageError.code === 'BucketNotFound'
    || (typeof storageError.message === 'string' && /bucket not found/i.test(storageError.message));
  return notFound && bucketMissing;
}

@Injectable()
export class StaffRepository {
  private readonly logger = new Logger(StaffRepository.name);

  constructor(private readonly supabase: SupabaseService) {}

  async testRideRequests(page: number, pageSize: number, status?: string) {
    let query = this.supabase.client.from('test_ride_requests').select('id,contact_name,contact_phone,product_model_id,preferred_showroom,preferred_time_window,status,staff_note,created_at', { count: 'exact' });
    if (status) query = query.eq('status', status);
    const { data, error, count } = await query.order('created_at', { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
    if (error) throw error;
    return { items: data ?? [], total: count ?? 0, page, pageSize };
  }

  async updateTestRideRequest(actorId: string, id: string, status: string, note?: string) {
    const { data, error } = await this.supabase.client.rpc('staff_update_test_ride_request', { p_actor: actorId, p_request_id: id, p_status: status, p_note: note ?? null });
    if (error) throw error;
    return data;
  }

  private async mutate(actorId: string, action: string, entityId?: string, data: Record<string, unknown> = {}) {
    const { data: result, error } = await this.supabase.client.rpc('revhub_staff_mutation', { p_actor: actorId, p_action: action, p_entity_id: entityId ?? null, p_data: data });
    if (error) throw error;
    return result;
  }

  async productList(query?: string) {
    let request = this.supabase.client.from('product_models').select('id,slug,name,name_en,brand,category,category_en,base_price,specs,description,description_en,highlight_reason,highlight_reason_en,model_year,is_active,is_new_arrival,is_best_seller,rating,reviews_count,product_variants(id,color,individual_vehicles(status,deleted_at)),product_images(id,source_url,storage_path,alt_text,sort_order)', { count: 'exact' }).is('deleted_at', null);
    if (query) {
      const term = query.trim().replace(/[%_*,().]/g, '');
      if (term) request = request.or(`name.ilike.%${term}%,name_en.ilike.%${term}%,slug.ilike.%${term}%`);
    }
    const { data, error } = await request.order('name');
    if (error) throw error;
    return (data ?? []).map((product) => {
      const vehicles = (product.product_variants ?? []).flatMap((v: { individual_vehicles?: Array<{ status?: string; deleted_at?: string | null }> }) =>
        (v.individual_vehicles ?? []).filter((iv) => !iv.deleted_at),
      );
      return {
        ...product,
        availability: {
          available: vehicles.filter((iv) => iv.status === 'AVAILABLE').length,
          reserved: vehicles.filter((iv) => iv.status === 'RESERVED').length,
        },
        product_variants: (product.product_variants ?? []).map((v: { id: string; color: string }) => ({ id: v.id, color: v.color })),
        product_images: (product.product_images ?? []).map((image) => ({ ...image, source_url: productImageUrl(this.supabase, image) })),
      };
    });
  }
  async product(id: string) {
    const { data, error } = await this.supabase.client.from('product_models').select('id,slug,name,name_en,brand,category,category_en,base_price,specs,description,description_en,highlight_reason,highlight_reason_en,model_year,is_active,is_new_arrival,is_best_seller,rating,reviews_count,product_variants(id,color,individual_vehicles(status,deleted_at)),product_images(id,source_url,storage_path,alt_text,sort_order)').eq('id', id).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!data) return data;
    const vehicles = (data.product_variants ?? []).flatMap((v: { individual_vehicles?: Array<{ status?: string; deleted_at?: string | null }> }) =>
      (v.individual_vehicles ?? []).filter((iv) => !iv.deleted_at),
    );
    return {
      ...data,
      availability: {
        available: vehicles.filter((iv) => iv.status === 'AVAILABLE').length,
        reserved: vehicles.filter((iv) => iv.status === 'RESERVED').length,
      },
      product_variants: (data.product_variants ?? []).map((v: { id: string; color: string }) => ({ id: v.id, color: v.color })),
      product_images: (data.product_images ?? []).map((image) => ({ ...image, source_url: productImageUrl(this.supabase, image) })),
    };
  }
  async updateProduct(actorId: string, id: string, patch: Record<string, unknown>) {
    if (patch.isActive === true) {
      const { data: current, error: currentError } = await this.supabase.client
        .from('product_models')
        .select('id,category,specs,product_images(id)')
        .eq('id', id)
        .is('deleted_at', null)
        .maybeSingle();
      if (currentError) throw currentError;
      if (!current) throw new NotFoundException('Product not found');
      const mergedSpecs = patch.specs && typeof patch.specs === 'object' && !Array.isArray(patch.specs)
        ? patch.specs
        : current.specs;
      if (missingPhysicalSpecs(mergedSpecs, current.category).length > 0) {
        throw new BadRequestException('Cannot activate a product with incomplete physical specifications.');
      }
      if (!Array.isArray(current.product_images) || current.product_images.length === 0) {
        throw new BadRequestException('Cannot activate a product without at least one gallery image.');
      }
    }
    const { data, error } = await this.supabase.client.rpc('revhub_admin_update_product', {
      p_actor: actorId,
      p_product_id: id,
      p_data: patch,
    });
    if (!error) return data;
    if ((error as { code?: string }).code !== 'PGRST202') throw error;

    const { data: beforeRow, error: fetchError } = await this.supabase.client
      .from('product_models')
      .select('*')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle();
    if (fetchError) throw fetchError;
    if (!beforeRow) throw new NotFoundException('Product not found');

    const updateFields: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) updateFields.name = patch.name;
    if (patch.nameEn !== undefined) updateFields.name_en = patch.nameEn;
    if (patch.basePrice !== undefined) updateFields.base_price = patch.basePrice;
    if (patch.description !== undefined) updateFields.description = patch.description;
    if (patch.descriptionEn !== undefined) updateFields.description_en = patch.descriptionEn;
    if (patch.highlightReason !== undefined) updateFields.highlight_reason = patch.highlightReason;
    if (patch.highlightReasonEn !== undefined) updateFields.highlight_reason_en = patch.highlightReasonEn;
    if (patch.specs !== undefined) updateFields.specs = patch.specs;
    if (patch.isActive !== undefined) updateFields.is_active = patch.isActive;
    if (patch.isNewArrival !== undefined) updateFields.is_new_arrival = patch.isNewArrival;
    if (patch.isBestSeller !== undefined) updateFields.is_best_seller = patch.isBestSeller;

    const { data: afterRow, error: updateError } = await this.supabase.client
      .from('product_models')
      .update(updateFields)
      .eq('id', id)
      .select('*')
      .single();
    if (updateError) throw updateError;

    await this.supabase.client.from('audit_logs').insert({
      actor_id: actorId,
      action: 'PRODUCT_UPDATED',
      entity: 'PRODUCT',
      entity_id: id,
      before_data: beforeRow,
      after_data: afterRow,
    });
    return afterRow;
  }
  async uploadProductImages(productId: string, files: ProductImageUpload[]) {
    const { data: product, error: productError } = await this.supabase.client.from('product_models').select('id').eq('id', productId).is('deleted_at', null).maybeSingle();
    if (productError) throw productError;
    if (!product) throw new NotFoundException('Product not found');

    const { data: lastImage, error: imagesError } = await this.supabase.client.from('product_images').select('sort_order').eq('product_model_id', productId).order('sort_order', { ascending: false }).limit(1).maybeSingle();
    if (imagesError) throw imagesError;
    const firstSortOrder = (lastImage?.sort_order ?? -1) + 1;
    const storage = this.supabase.client.storage.from(PRODUCT_IMAGE_BUCKET);
    const storagePaths: string[] = [];

    try {
      for (const file of files) {
        const path = `${productId}/${randomUUID()}.${file.extension}`;
        const { error } = await storage.upload(path, file.buffer, { contentType: file.contentType, upsert: false });
        if (error) {
          if (isMissingProductImageBucket(error)) {
            this.logger.error('Supabase Storage reported that bucket "product-images" does not exist. Check storage.buckets and confirm the backend SUPABASE_URL points to this project.');
            throw new ProductImageStorageNotConfiguredException();
          }
          throw error;
        }
        storagePaths.push(path);
      }

      const rows = storagePaths.map((storage_path, index) => ({
        product_model_id: productId,
        storage_path,
        sort_order: firstSortOrder + index,
      }));
      const { data: images, error: insertError } = await this.supabase.client.from('product_images').insert(rows).select('id,storage_path,sort_order');
      if (insertError) throw insertError;
      if (!images || images.length !== files.length) throw new Error('Product image records were not returned after insert.');

      return {
        images: images.map((image) => ({
          id: image.id,
          url: storage.getPublicUrl(image.storage_path).data.publicUrl,
          sortOrder: image.sort_order,
        })),
      };
    } catch (error) {
      if (!storagePaths.length) throw error;
      let cleanupError: Error | null = null;
      try {
        const { error: removalError } = await storage.remove(storagePaths);
        cleanupError = removalError;
      } catch (removalError) {
        cleanupError = removalError instanceof Error ? removalError : new Error('Storage cleanup failed.');
      }
      if (cleanupError) {
        this.logger.error(`Failed to clean up product image objects after an unsuccessful upload: ${cleanupError.message}`);
        throw new InternalServerErrorException('Image upload failed and temporary files could not be removed. Please contact support.');
      }
      throw error;
    }
  }
  async deleteProductImage(productId: string, imageId: string) {
    const { data: image, error: lookupError } = await this.supabase.client
      .from('product_images')
      .select('id,storage_path')
      .eq('id', imageId)
      .eq('product_model_id', productId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!image) throw new NotFoundException('Product image not found');

    const [{ data: product, error: productError }, { count: imageCount, error: countError }] = await Promise.all([
      this.supabase.client.from('product_models').select('is_active').eq('id', productId).is('deleted_at', null).maybeSingle(),
      this.supabase.client.from('product_images').select('id', { count: 'exact', head: true }).eq('product_model_id', productId),
    ]);
    if (productError) throw productError;
    if (countError) throw countError;
    if (product?.is_active && (imageCount ?? 0) <= 1) {
      throw new BadRequestException('Cannot delete the last image of an active product.');
    }

    const { error: deleteError } = await this.supabase.client
      .from('product_images')
      .delete()
      .eq('id', imageId)
      .eq('product_model_id', productId);
    if (deleteError) throw deleteError;

    if (image.storage_path) {
      const { error: storageError } = await this.supabase.client.storage.from(PRODUCT_IMAGE_BUCKET).remove([image.storage_path]);
      if (storageError) {
        this.logger.warn(`Could not delete storage object for removed product image ${imageId}: ${storageError.message}`);
      }
    }
    return { deleted: true, id: imageId };
  }
  createVehicle(actorId: string, input: { vin: string; variantId: string }) { return this.mutate(actorId, 'create_vehicle', undefined, input); }
  updateVehicle(actorId: string, id: string, patch: Record<string, unknown>) { return this.mutate(actorId, 'update_vehicle', id, patch); }
  deactivateVehicle(actorId: string, id: string) { return this.mutate(actorId, 'deactivate_vehicle', id); }
  recordTaskOutcome(actorId: string, id: string, input: Record<string, unknown>) { return this.mutate(actorId, 'task_outcome', id, input); }
  reassignLead(actorId: string, id: string, ownerSellerId: string) { return this.mutate(actorId, 'reassign_lead', id, { ownerSellerId }); }
  createApproval(actorId: string, input: Record<string, unknown>) { return this.mutate(actorId, 'create_approval', undefined, input); }
  decideApproval(actorId: string, id: string, input: Record<string, unknown>) { return this.mutate(actorId, 'decide_approval', id, input); }

  async updateSettings(actorId: string, patch: { reservationHoldHours?: number; checkoutHoldMinutes?: number; minDepositAmount?: number; avgGasPricePerLiter?: number }) {
    const values: Record<string, number> = {};
    if (patch.reservationHoldHours !== undefined) values.seller_hold_hours = patch.reservationHoldHours;
    if (patch.checkoutHoldMinutes !== undefined) values.checkout_hold_minutes = patch.checkoutHoldMinutes;
    if (patch.minDepositAmount !== undefined) values.min_deposit_amount = patch.minDepositAmount;
    if (patch.avgGasPricePerLiter !== undefined) values.avg_gas_price_per_liter = patch.avgGasPricePerLiter;
    try {
      await this.mutate(actorId, 'update_settings', undefined, values);
    } catch (error) {
      if ((error as { code?: string }).code !== '42702') throw error;
      for (const [cfgKey, cfgValue] of Object.entries(values)) {
        const { data: beforeRow } = await this.supabase.client
          .from('system_configs')
          .select('*')
          .eq('key', cfgKey)
          .maybeSingle();
        const { data: afterRow, error: upsertError } = await this.supabase.client
          .from('system_configs')
          .upsert({ key: cfgKey, value: cfgValue, updated_by: actorId }, { onConflict: 'key' })
          .select('*')
          .single();
        if (upsertError) throw upsertError;
        await this.supabase.client.from('audit_logs').insert({
          actor_id: actorId,
          action: 'SETTING_UPDATED',
          entity: 'SETTING',
          entity_id: null,
          before_data: beforeRow,
          after_data: afterRow,
        });
      }
    }
    return this.settings();
  }

  async staffList() {
    const { data: profiles, error } = await this.supabase.client.from('user_profiles').select('id,role,full_name,phone,department,deleted_at').in('role', ['SELLER','ADMIN']).order('full_name');
    if (error) throw error;
    const rows = profiles ?? [];
    const sellerIds = rows.filter((profile) => profile.role === 'SELLER').map((profile) => profile.id);
    const fetchEmailsInBatches = async () => {
      const entries: Array<readonly [string, string]> = [];
      for (let i = 0; i < rows.length; i += 10) {
        const batch = rows.slice(i, i + 10);
        const resolved = await Promise.all(
          batch.map(async (profile) => {
            const { data: authData } = await this.supabase.client.auth.admin.getUserById(profile.id);
            return [profile.id, authData?.user?.email ?? ''] as const;
          }),
        );
        entries.push(...resolved);
      }
      return entries;
    };
    const [emailEntries, leads] = await Promise.all([
      fetchEmailsInBatches(),
      sellerIds.length
        ? this.supabase.client.from('leads').select('id,owner_seller_id').in('owner_seller_id', sellerIds).then(({ data, error: leadsError }) => {
            if (leadsError) throw leadsError;
            return data ?? [];
          })
        : Promise.resolve([] as Array<{ id: string; owner_seller_id: string }>),
    ]);
    const emailById = new Map<string, string>(emailEntries);
    return rows.map((profile) => ({ ...profile, email: emailById.get(profile.id) ?? '', status: profile.deleted_at ? 'INACTIVE' : 'ACTIVE', assigned_lead_ids: leads.filter((lead) => lead.owner_seller_id === profile.id).map((lead) => lead.id) }));
  }
  async createStaff(actorId: string, input: { email: string; name: string; phone: string; department?: string }) {
    const { data, error } = await this.supabase.client.auth.admin.inviteUserByEmail(input.email.toLowerCase(), { data: { full_name: input.name, phone: input.phone } });
    if (error) throw error;
    if (!data.user) throw new Error('Supabase did not create the invited user');
    try { return { ...await this.mutate(actorId, 'promote_to_seller', data.user.id, { fullName: input.name, phone: input.phone, department: input.department ?? '' }) as Record<string, unknown>, email: data.user.email }; }
    catch (cause) { await this.supabase.client.auth.admin.deleteUser(data.user.id); throw cause; }
  }
  async updateStaff(actorId: string, id: string, patch: { name?: string; email?: string; phone?: string; department?: string }) {
    const { data: result, error } = await this.supabase.client.auth.admin.getUserById(id); if (error) throw error;
    const updated = await this.mutate(actorId, 'update_staff', id, { fullName: patch.name, phone: patch.phone, department: patch.department });
    if (patch.email && result.user && patch.email.toLowerCase() !== (result.user.email ?? '').toLowerCase()) {
      const { error: emailError } = await this.supabase.client.auth.admin.updateUserById(id, { email: patch.email.toLowerCase() });
      if (emailError) throw emailError;
    }
    return { ...(updated as Record<string, unknown>), email: patch.email ?? result.user?.email ?? '' };
  }
  async deactivateStaff(actorId: string, id: string, replacementSellerId: string) {
    const result = await this.mutate(actorId, 'deactivate_staff', id, { replacementSellerId });
    try {
      const { error } = await this.supabase.client.auth.admin.updateUserById(id, { ban_duration: '876000h' });
      if (error) {
        this.logger.warn(`Could not ban deactivated staff account ${id} in Supabase Auth: ${error.message}`);
      }
    } catch (error) {
      this.logger.warn(`Failed to revoke Supabase Auth access for deactivated staff ${id}: ${error instanceof Error ? error.message : String(error)}`);
    }
    return result;
  }

  async adminOrders(page: number, pageSize: number, actor?: RequestPrincipal) {
    let query = this.supabase.client.from('orders').select('id,buyer_id,assigned_seller_id,order_code,status,total_amount,deposit_amount,checkout_snapshot,created_at,order_items(id,product_id,product_name_snapshot,variant_snapshot,base_price,total_amount)', { count: 'exact' }).is('deleted_at', null);
    if (actor?.role === 'SELLER') query = query.eq('assigned_seller_id', actor.userId);
    const from = (page - 1) * pageSize; const { data, error, count } = await query.order('created_at', { ascending: false }).range(from, from + pageSize - 1); if (error) throw error;
    return { data: data ?? [], page, pageSize, total: count ?? 0 };
  }
  async customers(page: number, pageSize: number, queryText?: string) {
    let query = this.supabase.client.from('user_profiles').select('id,role,full_name,phone,created_at', { count: 'exact' }).eq('role','CUSTOMER').is('deleted_at', null);
    if (queryText) {
      const term = queryText.trim().replace(/[%_*,().]/g, '');
      if (term) query = query.or(`full_name.ilike.%${term}%,phone.ilike.%${term}%`);
    }
    const from = (page - 1) * pageSize; const { data, error, count } = await query.order('created_at', { ascending: false }).range(from, from + pageSize - 1); if (error) throw error;
    return { data: data ?? [], page, pageSize, total: count ?? 0 };
  }
  async customer(id: string) {
    const { data, error } = await this.supabase.client.from('user_profiles').select('id,role,full_name,phone,created_at,orders(id,order_code,status,total_amount,created_at)').eq('id', id).eq('role','CUSTOMER').is('deleted_at', null).maybeSingle();
    if (error) throw error;
    return data;
  }

  async leads(user: RequestPrincipal, page: number, pageSize: number, search?: string, status?: string) {
    let query = this.supabase.client.from('leads').select('id,customer_id,owner_seller_id,name,phone,status,notes,created_at,updated_at,lead_orders(order_id)', { count: 'exact' });
    if (user.role !== 'ADMIN') query = query.eq('owner_seller_id', user.userId);
    if (search) {
      const term = search.trim().replace(/[%_*,().]/g, '');
      if (term) query = query.or(`name.ilike.%${term}%,phone.ilike.%${term}%`);
    }
    if (status) query = query.eq('status', status);
    const from = (page - 1) * pageSize;
    const { data, error, count } = await query.order('updated_at', { ascending: false }).range(from, from + pageSize - 1);
    if (error) throw error;
    return { data: data ?? [], page, pageSize, total: count ?? 0 };
  }

  async lead(user: RequestPrincipal, id: string) {
    let query = this.supabase.client.from('leads').select('id,customer_id,owner_seller_id,name,phone,status,notes,created_at,updated_at,lead_orders(order_id)');
    if (user.role !== 'ADMIN') query = query.eq('owner_seller_id', user.userId);
    const { data, error } = await query.eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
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
