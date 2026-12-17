import { BadRequestException, Injectable } from '@nestjs/common';
import { StaffRepository } from './staff.repository';
import { missingPhysicalSpecs } from '../catalog/physical-specs';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import type { UploadedProductImage } from './uploaded-product-image';

const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_COUNT = 6;
const imageTypes = {
  'image/jpeg': {
    extension: 'jpg',
    matches: (buffer: Buffer) => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  },
  'image/png': {
    extension: 'png',
    matches: (buffer: Buffer) => buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  'image/webp': {
    extension: 'webp',
    matches: (buffer: Buffer) => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP',
  },
} as const;

type ProductImageUpload = {
  buffer: Buffer;
  contentType: keyof typeof imageTypes;
  extension: (typeof imageTypes)[keyof typeof imageTypes]['extension'];
};

@Injectable()
export class StaffService {
  constructor(private readonly repository: StaffRepository) {}
  testRideRequests(page: number, pageSize: number, status?: string) { return this.repository.testRideRequests(page, pageSize, status); }
  async updateTestRideRequest(user: RequestPrincipal, id: string, status: string, note?: string) {
    const result = await this.repository.updateTestRideRequest(user.userId, id, status, note);
    if (!result) throw new BadRequestException('Request not found or already processed.');
    return result;
  }
  leads(user: RequestPrincipal, page: number, pageSize: number, search?: string, status?: string) { return this.repository.leads(user, page, pageSize, search, status); }
  lead(user: RequestPrincipal, id: string) { return this.repository.lead(user, id); }
  tasks(user: RequestPrincipal, page: number, pageSize: number) { return this.repository.tasks(user, page, pageSize); }
  approvals(user: RequestPrincipal, page: number, pageSize: number) { return this.repository.approvals(user, page, pageSize); }
  settings() { return this.repository.settings(); }
  audit(page: number, pageSize: number) { return this.repository.audit(page, pageSize); }
  productList(query?: string) { return this.repository.productList(query); }
  async incompleteProducts(query?: string) {
    const products = await this.repository.productList(query);
    return products.flatMap((product) => {
      const missingSpecs = missingPhysicalSpecs(product.specs, product.category);
      return missingSpecs.length ? [{ ...product, missingSpecs, missingSpecsCount: missingSpecs.length }] : [];
    });
  }
  product(id: string) { return this.repository.product(id); }
  updateProduct(user: RequestPrincipal, id: string, patch: Record<string, unknown>) {
    if (patch.specs && typeof patch.specs === 'object' && !Array.isArray(patch.specs)) {
      const specs = patch.specs as Record<string, unknown>;
      const fit = specs.ergonomics;
      if (fit !== undefined) {
        if (!fit || typeof fit !== 'object' || Array.isArray(fit)) throw new BadRequestException('specs.ergonomics must be an object.');
        const geometry = fit as Record<string, unknown>;
        const positiveKeys = ['seatReferenceHeightMm','frontSeatWidthMm'];
        const offsetKeys = ['handlebarOffsetXMm','handlebarOffsetYMm','footrestOffsetXMm','footrestOffsetYMm'];
        for (const key of positiveKeys) if (geometry[key] !== undefined && geometry[key] !== null && (typeof geometry[key] !== 'number' || !Number.isFinite(geometry[key]) || Number(geometry[key]) <= 0)) throw new BadRequestException(`Invalid specs.ergonomics.${key}.`);
        for (const key of offsetKeys) if (geometry[key] !== undefined && geometry[key] !== null && (typeof geometry[key] !== 'number' || !Number.isFinite(geometry[key]))) throw new BadRequestException(`Invalid specs.ergonomics.${key}.`);
        const hasMeasurement = [...positiveKeys, ...offsetKeys].some((key) => geometry[key] !== undefined && geometry[key] !== null);
        if (hasMeasurement) {
          if (!['MANUFACTURER','REVHUB_MEASURED'].includes(String(geometry.measurementSourceType))) throw new BadRequestException('Invalid ergonomic measurement source type.');
          for (const key of ['measurementSourceUrl','measurementSourceName','measurementMethod','measurementCheckedAt']) if (typeof geometry[key] !== 'string' || !String(geometry[key]).trim()) throw new BadRequestException(`Missing specs.ergonomics.${key}.`);
          try { const url = new URL(String(geometry.measurementSourceUrl)); if (!['http:','https:'].includes(url.protocol)) throw new Error(); } catch { throw new BadRequestException('Ergonomic measurement source URL must use HTTP or HTTPS.'); }
          if (!Number.isFinite(Date.parse(String(geometry.measurementCheckedAt))) || Date.parse(String(geometry.measurementCheckedAt)) > Date.now()) throw new BadRequestException('Invalid ergonomic measurement check date.');
        }
      }
    }
    return this.repository.updateProduct(user.userId, id, patch);
  }
  uploadProductImages(id: string, files: UploadedProductImage[]) {
    if (files.length > MAX_IMAGE_COUNT) throw new BadRequestException(`files: Upload no more than ${MAX_IMAGE_COUNT} images at a time.`);
    const uploads: ProductImageUpload[] = files.map((file) => {
      if (file.size > MAX_IMAGE_SIZE_BYTES || file.buffer.length > MAX_IMAGE_SIZE_BYTES) {
        throw new BadRequestException('files: Each image must be 5 MB or smaller.');
      }
      const imageType = Object.hasOwn(imageTypes, file.mimetype)
        ? imageTypes[file.mimetype as keyof typeof imageTypes]
        : undefined;
      if (!imageType || !imageType.matches(file.buffer)) {
        throw new BadRequestException('files: Images must be valid JPEG, PNG, or WebP files.');
      }
      return { buffer: file.buffer, contentType: file.mimetype as keyof typeof imageTypes, extension: imageType.extension };
    });
    if (!uploads.length) throw new BadRequestException('files: Select at least one image.');
    return this.repository.uploadProductImages(id, uploads);
  }
  deleteProductImage(productId: string, imageId: string) {
    return this.repository.deleteProductImage(productId, imageId);
  }
  createVehicle(user: RequestPrincipal, input: { vin: string; variantId: string }) { return this.repository.createVehicle(user.userId, { ...input, vin: input.vin.trim().toUpperCase() }); }
  updateVehicle(user: RequestPrincipal, id: string, patch: Record<string, unknown>) {
    const normalized = typeof patch.vin === 'string' ? { ...patch, vin: patch.vin.trim().toUpperCase() } : patch;
    return this.repository.updateVehicle(user.userId, id, normalized);
  }
  deactivateVehicle(user: RequestPrincipal, id: string) { return this.repository.deactivateVehicle(user.userId, id); }
  recordTaskOutcome(user: RequestPrincipal, id: string, input: Record<string, unknown>) { return this.repository.recordTaskOutcome(user.userId, id, input); }
  reassignLead(user: RequestPrincipal, id: string, ownerSellerId: string) { return this.repository.reassignLead(user.userId, id, ownerSellerId); }
  createApproval(user: RequestPrincipal, input: Record<string, unknown>) { return this.repository.createApproval(user.userId, input); }
  decideApproval(user: RequestPrincipal, id: string, input: Record<string, unknown>) { return this.repository.decideApproval(user.userId, id, input); }
  updateSettings(user: RequestPrincipal, patch: { reservationHoldHours?: number; checkoutHoldMinutes?: number; minDepositAmount?: number; avgGasPricePerLiter?: number }) { return this.repository.updateSettings(user.userId, patch); }
  staffList() { return this.repository.staffList(); }
  createStaff(user: RequestPrincipal, input: { email: string; name: string; phone: string; department?: string }) { return this.repository.createStaff(user.userId, input); }
  updateStaff(user: RequestPrincipal, id: string, patch: { name?: string; email?: string; phone?: string; department?: string }) { return this.repository.updateStaff(user.userId, id, patch); }
  deactivateStaff(user: RequestPrincipal, id: string, replacementSellerId: string) { return this.repository.deactivateStaff(user.userId, id, replacementSellerId); }
  orders(page: number, pageSize: number, user?: RequestPrincipal) { return this.repository.adminOrders(page, pageSize, user); }
  customers(page: number, pageSize: number, query?: string) { return this.repository.customers(page, pageSize, query); }
  customer(id: string) { return this.repository.customer(id); }
}
