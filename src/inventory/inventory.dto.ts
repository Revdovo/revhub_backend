import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, Matches } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CatalogQueryDto {
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) @Matches(/^[\p{L}\p{N} .'-]+$/u) q?: string;
  @ApiPropertyOptional({ enum: ['Honda', 'Yamaha', 'Suzuki', 'Vespa', 'VinFast', 'SYM', 'Piaggio', 'Kawasaki', 'BMW Motorrad', 'Triumph', 'Royal Enfield', 'Ducati', 'Harley-Davidson', 'CFMoto', 'YADEA', 'Dat Bike', 'Selex'] }) @IsOptional() @IsString() @IsIn(['Honda', 'Yamaha', 'Suzuki', 'Vespa', 'VinFast', 'SYM', 'Piaggio', 'Kawasaki', 'BMW Motorrad', 'Triumph', 'Royal Enfield', 'Ducati', 'Harley-Davidson', 'CFMoto', 'YADEA', 'Dat Bike', 'Selex']) brand?: string;
  @ApiPropertyOptional({ enum: ['SCOOTER', 'UNDERBONE', 'MANUAL', 'ELECTRIC'] }) @IsOptional() @IsString() @IsIn(['SCOOTER', 'UNDERBONE', 'MANUAL', 'ELECTRIC']) category?: string;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) minPrice?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxPrice?: number;
  @ApiPropertyOptional({ enum: ['price_asc', 'price_desc', 'rating_desc', 'name_asc'], default: 'name_asc' }) @IsOptional() @IsIn(['price_asc', 'price_desc', 'rating_desc', 'name_asc']) sort = 'name_asc';
  @ApiPropertyOptional({ minimum: 1, maximum: 10000, default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class InventoryQueryDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) modelId?: string;
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) @Matches(/^[\p{L}\p{N} .'-]+$/u) q?: string;
  @ApiPropertyOptional({ enum: ['SCOOTER', 'UNDERBONE', 'MANUAL', 'ELECTRIC'] }) @IsOptional() @IsIn(['SCOOTER', 'UNDERBONE', 'MANUAL', 'ELECTRIC']) category?: string;
  @ApiPropertyOptional({ enum: ['AVAILABLE', 'RESERVED', 'SOLD'] }) @IsOptional() @IsIn(['AVAILABLE', 'RESERVED', 'SOLD']) status?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 10000, default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class HoldVehicleDto {
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) customerName!: string;
  @ApiProperty({ maxLength: 24 }) @IsString() @MaxLength(24) @Matches(/^\+?[0-9 ()-]{9,24}$/) customerPhone!: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 168 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(168) durationHours?: number;
  @ApiPropertyOptional({ maxLength: 240 }) @IsOptional() @IsString() @MaxLength(240) reason?: string;
}

export class HoldExtendDto {
  @ApiPropertyOptional({ enum: [24, 48, 72], default: 24 }) @IsOptional() @Type(() => Number) @IsIn([24, 48, 72]) additionalHours = 24;
}

export class HoldListQueryDto {
  @ApiPropertyOptional({ enum: ['ACTIVE', 'RELEASED', 'EXPIRED', 'CONVERTED'], default: 'ACTIVE' }) @IsOptional() @IsIn(['ACTIVE', 'RELEASED', 'EXPIRED', 'CONVERTED']) status = 'ACTIVE';
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) sellerId?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 10000, default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class ConvertHoldToOrderDto {
  @ApiPropertyOptional({ maxLength: 120, default: 'TP. Hồ Chí Minh' }) @IsOptional() @IsString() @MaxLength(120) province?: string;
  @ApiPropertyOptional({ enum: ['SELF', 'FULL'], default: 'SELF' }) @IsOptional() @IsIn(['SELF', 'FULL']) paperworkPackage?: 'SELF' | 'FULL';
  @ApiPropertyOptional({ maxLength: 20 }) @IsOptional() @IsString() @MaxLength(20) identityNumber?: string;
}
