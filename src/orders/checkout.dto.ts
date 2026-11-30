import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
export class CheckoutDto {
  @ApiProperty({ format: 'uuid', description: 'Existing product variant identifier' }) @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) variantId!: string;
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) fullName!: string;
  @ApiProperty({ maxLength: 32 }) @IsString() @MaxLength(32) phone!: string;
  @ApiProperty({ maxLength: 20 }) @IsString() @MaxLength(20) identityNumber!: string;
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) province!: string;
  @ApiPropertyOptional({ maxLength: 300 }) @IsOptional() @IsString() @MaxLength(300) deliveryAddress?: string;
  @ApiProperty({ enum: ['STORE', 'HOME'] }) @IsIn(['STORE', 'HOME']) deliveryMethod!: 'STORE' | 'HOME';
  @ApiProperty({ enum: ['SELF', 'FULL'] }) @IsIn(['SELF', 'FULL']) paperworkPackage!: 'SELF' | 'FULL';
}
