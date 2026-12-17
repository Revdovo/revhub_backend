import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { VIETNAM_PROVINCES, resolveCanonicalProvince } from './vietnam-provinces';

const trimString = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CheckoutDto {
  @ApiProperty({ format: 'uuid', description: 'Existing product variant identifier' }) @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) variantId!: string;
  @ApiProperty({ maxLength: 120 }) @Transform(trimString) @IsString() @IsNotEmpty() @MinLength(2) @MaxLength(120) fullName!: string;
  @ApiProperty({ maxLength: 32 }) @Transform(trimString) @IsString() @IsNotEmpty() @Matches(/^\+?[0-9 ()-]{9,24}$/, { message: 'phone must be a valid phone number' }) @MaxLength(32) phone!: string;
  @ApiProperty({ maxLength: 20 }) @Transform(trimString) @IsString() @IsNotEmpty() @Matches(/^\d{9}(\d{3})?$/, { message: 'identityNumber must be 9 or 12 digits' }) @MaxLength(20) identityNumber!: string;
  @ApiProperty({ enum: VIETNAM_PROVINCES }) @Transform(({ value }) => resolveCanonicalProvince(value)) @IsString() @IsIn(VIETNAM_PROVINCES, { message: 'province must be a valid Vietnam province or city' }) province!: string;
  @ApiPropertyOptional({ maxLength: 300 }) @IsOptional() @IsString() @MaxLength(300) deliveryAddress?: string;
  @ApiProperty({ enum: ['STORE'], default: 'STORE' }) @IsIn(['STORE']) deliveryMethod!: 'STORE';
  @ApiProperty({ enum: ['SELF', 'FULL'] }) @IsIn(['SELF', 'FULL']) paperworkPackage!: 'SELF' | 'FULL';
}
