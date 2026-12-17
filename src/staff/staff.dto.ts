import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';
import { PaginationQueryDto } from '../common/dto/pagination.dto';

export class AdminProductQueryDto {
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) q?: string;
}

export class CustomerQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) q?: string;
}

export class LeadQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) @Matches(/^[\p{L}\p{N} .'+()-]+$/u) q?: string;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'INVALID_PHONE', 'LOST_CUSTOMER'] }) @IsOptional() @IsIn(['ACTIVE', 'INVALID_PHONE', 'LOST_CUSTOMER']) status?: string;
}

export class TestRideRequestQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'CONTACTED', 'CLOSED'] }) @IsOptional() @IsIn(['PENDING','CONTACTED','CLOSED']) status?: string;
}
export class TestRideRequestStatusDto {
  @ApiProperty({ enum: ['CONTACTED','CLOSED'] }) @IsIn(['CONTACTED','CLOSED']) status!: string;
  @ApiPropertyOptional({ maxLength: 1000 }) @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class ProductPatchDto {
  @ApiPropertyOptional({ maxLength: 160 }) @IsOptional() @IsString() @MaxLength(160) name?: string;
  @ApiPropertyOptional({ maxLength: 160 }) @IsOptional() @IsString() @MaxLength(160) nameEn?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 10_000_000_000 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(10_000_000_000) basePrice?: number;
  @ApiPropertyOptional({ maxLength: 5000 }) @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @ApiPropertyOptional({ maxLength: 5000 }) @IsOptional() @IsString() @MaxLength(5000) descriptionEn?: string;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) highlightReason?: string;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) highlightReasonEn?: string;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true }) @ValidateIf((_, value) => value !== undefined) @IsObject() specs?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isNewArrival?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isBestSeller?: boolean;
}

export class VehicleCreateDto {
  @ApiProperty({ format: 'uuid' }) @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) variantId!: string;
  @ApiProperty({ minLength: 17, maxLength: 17, description: '17-character ISO 3779 VIN' }) @IsString() @Matches(/^[A-HJ-NPR-Z0-9]{17}$/i) vin!: string;
}
export class VehiclePatchDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) variantId?: string;
  @ApiPropertyOptional({ minLength: 17, maxLength: 17, description: '17-character ISO 3779 VIN' }) @IsOptional() @IsString() @Matches(/^[A-HJ-NPR-Z0-9]{17}$/i) vin?: string;
}
export class TaskOutcomeDto {
  @ApiProperty({ enum: ['CONTACTED','CALL_BACK','NO_ANSWER','INVALID_PHONE','LOST_CUSTOMER'] }) @IsIn(['CONTACTED','CALL_BACK','NO_ANSWER','INVALID_PHONE','LOST_CUSTOMER']) outcome!: string;
  @ApiPropertyOptional({ maxLength: 1000 }) @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(50) callbackAt?: string;
}
export class ApprovalCreateDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) leadId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) vehicleId?: string;
  @ApiProperty({ enum: ['HOLD_EXTENSION'] }) @IsIn(['HOLD_EXTENSION']) type!: string;
  @ApiProperty({ minimum: 1, maximum: 168 }) @Type(() => Number) @IsNumber() @Min(1) @Max(168) requestedValue!: number;
  @ApiProperty({ maxLength: 1000 }) @IsString() @MaxLength(1000) reason!: string;
}
export class ApprovalDecisionDto {
  @ApiProperty({ enum: ['APPROVED','REJECTED'] }) @IsIn(['APPROVED','REJECTED']) decision!: string;
  @ApiPropertyOptional({ maxLength: 1000 }) @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}
export class SettingsPatchDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 168 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(168) reservationHoldHours?: number;
  @ApiPropertyOptional({ minimum: 5, maximum: 1440 }) @IsOptional() @Type(() => Number) @IsInt() @Min(5) @Max(1440) checkoutHoldMinutes?: number;
  @ApiPropertyOptional({ minimum: 1000, maximum: 1_000_000_000 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1000) @Max(1_000_000_000) minDepositAmount?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) avgGasPricePerLiter?: number;
}
export class StaffCreateDto {
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) name!: string;
  @ApiProperty({ format: 'email' }) @IsEmail() email!: string;
  @ApiProperty({ maxLength: 32 }) @IsString() @MaxLength(32) phone!: string;
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) department?: string;
}
export class StaffPatchDto {
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional({ format: 'email' }) @IsOptional() @IsEmail() email?: string;
  @ApiPropertyOptional({ maxLength: 32 }) @IsOptional() @IsString() @MaxLength(32) phone?: string;
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) department?: string;
}
export class HandoverDto {
  @ApiProperty({ format: 'uuid' }) @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) replacementSellerId!: string;
}
export class LeadReassignDto {
  @ApiProperty({ format: 'uuid' }) @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) ownerSellerId!: string;
}
