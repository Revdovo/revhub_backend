import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, Matches } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CatalogQueryDto {
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) @Matches(/^[\p{L}\p{N} .'-]+$/u) q?: string;
  @ApiPropertyOptional({ enum: ['Honda', 'Yamaha', 'Suzuki', 'Vespa', 'VinFast'] }) @IsOptional() @IsString() @IsIn(['Honda', 'Yamaha', 'Suzuki', 'Vespa', 'VinFast']) brand?: string;
  @ApiPropertyOptional({ enum: ['SCOOTER', 'UNDERBONE', 'MANUAL', 'ELECTRIC'] }) @IsOptional() @IsString() @IsIn(['SCOOTER', 'UNDERBONE', 'MANUAL', 'ELECTRIC']) category?: string;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) minPrice?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxPrice?: number;
  @ApiPropertyOptional({ enum: ['price_asc', 'price_desc', 'rating_desc', 'name_asc'], default: 'name_asc' }) @IsOptional() @IsIn(['price_asc', 'price_desc', 'rating_desc', 'name_asc']) sort = 'name_asc';
  @ApiPropertyOptional({ minimum: 1, maximum: 10000, default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class InventoryQueryDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) modelId?: string;
  @ApiPropertyOptional({ maxLength: 17 }) @IsOptional() @IsString() @MaxLength(17) @Matches(/^[A-Za-z0-9-]+$/) vin?: string;
  @ApiPropertyOptional({ maxLength: 64 }) @IsOptional() @IsString() @MaxLength(64) color?: string;
  @ApiPropertyOptional({ enum: ['AVAILABLE', 'RESERVED', 'SOLD'] }) @IsOptional() @IsIn(['AVAILABLE', 'RESERVED', 'SOLD']) status?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 10000, default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class HoldVehicleDto {
  @ApiPropertyOptional({ maxLength: 240 }) @IsOptional() @IsString() @MaxLength(240) reason?: string;
}

export class HoldListQueryDto {
  @ApiPropertyOptional({ enum: ['ACTIVE', 'RELEASED', 'EXPIRED', 'CONVERTED'], default: 'ACTIVE' }) @IsOptional() @IsIn(['ACTIVE', 'RELEASED', 'EXPIRED', 'CONVERTED']) status = 'ACTIVE';
  @ApiPropertyOptional({ minimum: 1, maximum: 10000, default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
