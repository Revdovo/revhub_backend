import { BadRequestException, Body, Controller, Headers, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { Roles } from '../common/auth/roles.decorator';
import { OrdersService } from './orders.service';
import { CheckoutDto } from './checkout.dto';
@ApiTags('checkout') @ApiBearerAuth() @Controller('customer/orders')
export class CheckoutController {
  constructor(private readonly orders: OrdersService) {}
  @Roles('CUSTOMER') @Post() @ApiHeader({ name: 'Idempotency-Key', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } })
  create(@Body() body: CheckoutDto, @Headers() headers: Record<string, string | undefined>, @CurrentUser() user: RequestPrincipal) {
    const key = headers['idempotency-key'];
    if (!key || key.length > 128 || !/^[A-Za-z0-9._:-]{8,128}$/.test(key)) throw new BadRequestException('A valid Idempotency-Key is required');
    const { variantId, ...checkout } = body;
    return this.orders.checkout(variantId, key, checkout, user);
  }
}
