import { Transform } from 'class-transformer';
import { IsIn, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trimString = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateReviewDto {
  @ApiProperty({ format: 'uuid' }) @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) productModelId!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) orderId?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(1) @Max(5) rating?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(1) @Max(5) ratingFuel?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(1) @Max(5) ratingComfort?: number;
  @ApiPropertyOptional({ maxLength: 2000 }) @IsOptional() @IsString() @MaxLength(2000) comment?: string;
  @ApiPropertyOptional({ enum: ['vi', 'en'] }) @IsOptional() @IsIn(['vi', 'en']) language?: 'vi' | 'en';
}

export class CartVariantDto {
  @ApiProperty({ format: 'uuid' }) @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) variantId!: string;
}

export class CustomerProfilePatchDto {
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @Transform(trimString) @IsString() @MinLength(2) @MaxLength(120) fullName?: string;
  @ApiPropertyOptional({ maxLength: 32 }) @IsOptional() @Transform(trimString) @IsString() @Matches(/^\+?[0-9 ()-]{9,24}$/, { message: 'phone must be a valid phone number' }) @MaxLength(32) phone?: string;
}
