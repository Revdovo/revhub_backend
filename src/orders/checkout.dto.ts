import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
export class CheckoutDto {
  @ApiProperty({ format: 'uuid', description: 'Existing product variant identifier' }) @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) variantId!: string;
}
