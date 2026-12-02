import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
export class CreateRefundRequestDto { @ApiProperty({ minLength: 8, maxLength: 1000 }) @IsString() @MinLength(8) @MaxLength(1000) reason!: string; }
export class RefundDecisionDto {
  @ApiProperty({ enum: ['APPROVED','REJECTED'] }) @IsIn(['APPROVED','REJECTED']) decision!: 'APPROVED'|'REJECTED';
  @ApiPropertyOptional({ maxLength: 1000 }) @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}
export class RefundRequestQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['PENDING','PROCESSING','REFUNDED','REJECTED','FAILED'] })
  @IsOptional()
  @IsIn(['PENDING','PROCESSING','REFUNDED','REJECTED','FAILED'])
  status?: string;
}
