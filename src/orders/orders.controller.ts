import { Body, Controller, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { Roles } from '../common/auth/roles.decorator';
import { OrderTransitionDto } from './orders.dto';
import { OrdersService } from './orders.service';
@ApiTags('orders') @ApiBearerAuth() @Controller('staff/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}
  @Roles('SELLER','ADMIN') @Patch(':id/status') transition(@Param('id', ParseUUIDPipe) id: string, @Body() body: OrderTransitionDto, @CurrentUser() user: RequestPrincipal) {
    return this.orders.transition(id, body.status, body.reason, user);
  }
}
