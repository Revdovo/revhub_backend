import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
export class OrderTransitionDto {
  @ApiProperty({ enum: ['PENDING','DEPOSITED','DOCS_PROCESSING','READY_FOR_HANDOVER','COMPLETED','CANCELLED'] })
  @IsIn(['PENDING','DEPOSITED','DOCS_PROCESSING','READY_FOR_HANDOVER','COMPLETED','CANCELLED']) status!: string;
  @ApiPropertyOptional({ maxLength: 500, description: 'Required by the database function when cancelling' })
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
export class OrderAppointmentDto {
  @ApiProperty({ format: 'date-time' }) @IsDateString() startsAt!: string;
}
