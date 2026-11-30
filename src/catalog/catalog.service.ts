import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { CatalogRepository } from './catalog.repository';
import { CatalogQueryDto } from '../inventory/inventory.dto';
import { isSellableByPhysicalSpecs } from './physical-specs';

type CatalogResult = Awaited<ReturnType<CatalogRepository['list']>>;
type CacheEntry = { expiresAt: number; value: Promise<CatalogResult> };
const CATALOG_CACHE_TTL_MS = 15_000;
const MAX_CATALOG_CACHE_ENTRIES = 64;

@Injectable()
export class CatalogService implements OnModuleInit {
  private readonly logger = new Logger(CatalogService.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly repository: CatalogRepository) {}

  async onModuleInit() {
    let timeout: NodeJS.Timeout | undefined;
    const warmUp = this.list({ page: 1, pageSize: 1000, sort: 'name_asc' } as CatalogQueryDto)
      .then(() => undefined)
      .catch(() => this.logger.warn('Catalog cache warm-up failed; it will load on the first request'));
    await Promise.race([warmUp, new Promise<void>((resolve) => { timeout = setTimeout(resolve, 1500); })]);
    if (timeout) clearTimeout(timeout);
  }

  list(query: CatalogQueryDto) {
    if (query.minPrice !== undefined && query.maxPrice !== undefined && query.minPrice > query.maxPrice) throw new BadRequestException('Invalid price range');
    const key = JSON.stringify([query.q ?? '', query.brand ?? '', query.category ?? '', query.minPrice ?? null, query.maxPrice ?? null, query.sort]);
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value.then((result) => this.paginate(result, query));
    if (cached) this.cache.delete(key);

    const value = this.loadAll(query);
    this.cache.set(key, { value, expiresAt: Date.now() + CATALOG_CACHE_TTL_MS });
    if (this.cache.size > MAX_CATALOG_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    void value.catch(() => { if (this.cache.get(key)?.value === value) this.cache.delete(key); });
    return value.then((result) => this.paginate(result, query));
  }

  private paginate(result: CatalogResult, query: CatalogQueryDto): CatalogResult {
    const offset = (query.page - 1) * query.pageSize;
    return { ...result, data: result.data.slice(offset, offset + query.pageSize), page: query.page, pageSize: query.pageSize };
  }

  private async loadAll(query: CatalogQueryDto): Promise<CatalogResult> {
    const pageSize = 1000;
    const firstPage = await this.repository.list({ ...query, page: 1, pageSize });
    const pageCount = Math.ceil(firstPage.total / pageSize);
    const remainingPages = await Promise.all(
      Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) => this.repository.list({ ...query, page: index + 2, pageSize })),
    );
    const sellable = [firstPage, ...remainingPages]
      .flatMap((page) => page.data)
      .filter((model) => isSellableByPhysicalSpecs(model.specs, model.category));
    return { ...firstPage, data: sellable, total: sellable.length, page: 1, pageSize };
  }
  detail(id: string) { return this.repository.detail(id); }
  checkoutConfig() { return this.repository.checkoutConfig(); }
  reviews(id: string) { return this.repository.reviews(id); }
}

