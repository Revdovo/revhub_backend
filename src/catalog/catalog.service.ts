import { BadRequestException, Injectable } from '@nestjs/common';
import { CatalogRepository } from './catalog.repository';
import type { CatalogQueryDto } from '../inventory/inventory.dto';
@Injectable()
export class CatalogService {
  constructor(private readonly repository: CatalogRepository) {}
  list(query: CatalogQueryDto) { if (query.minPrice !== undefined && query.maxPrice !== undefined && query.minPrice > query.maxPrice) throw new BadRequestException('Invalid price range'); return this.repository.list(query); }
  detail(id: string) { return this.repository.detail(id); }
  reviews(id: string) { return this.repository.reviews(id); }
}

