import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Post, Query, Body, Patch, Put, Delete } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { CustomerService } from './customer.service';
import { CartVariantDto, CreateReviewDto, CustomerProfilePatchDto } from './customer.dto';
import { Roles } from '../common/auth/roles.decorator';
import { OrdersService } from '../orders/orders.service';
import { OrderAppointmentDto } from '../orders/orders.dto';

@ApiTags('customer') @ApiBearerAuth() @Roles('CUSTOMER') @Controller('customer')
export class CustomerController {
  constructor(private readonly customer: CustomerService, private readonly ordersService: OrdersService) {}
  @Roles('CUSTOMER', 'SELLER', 'ADMIN') @Get('profile') profile(@CurrentUser() user: RequestPrincipal) { return this.customer.profile(user); }
  @Roles('CUSTOMER', 'SELLER', 'ADMIN') @Patch('profile') updateProfile(@Body() body: CustomerProfilePatchDto, @CurrentUser() user: RequestPrincipal) {
    if (body.fullName === undefined && body.phone === undefined) throw new BadRequestException('At least one profile field is required');
    return this.customer.updateProfile(body, user);
  }
  @Get('cart') cart(@CurrentUser() user: RequestPrincipal) { return this.customer.cart(user); }
  @Put('cart/:modelId') putCart(@Param('modelId', ParseUUIDPipe) modelId: string, @Body() body: CartVariantDto, @CurrentUser() user: RequestPrincipal) { return this.customer.putCart(modelId, body.variantId, user); }
  @Delete('cart/:modelId') deleteCart(@Param('modelId', ParseUUIDPipe) modelId: string, @CurrentUser() user: RequestPrincipal) { return this.customer.deleteCart(modelId, user); }
  @Get('favorites') favorites(@CurrentUser() user: RequestPrincipal) { return this.customer.favorites(user); }
  @Put('favorites/:modelId') putFavorite(@Param('modelId', ParseUUIDPipe) modelId: string, @CurrentUser() user: RequestPrincipal) { return this.customer.putFavorite(modelId, user); }
  @Delete('favorites/:modelId') deleteFavorite(@Param('modelId', ParseUUIDPipe) modelId: string, @CurrentUser() user: RequestPrincipal) { return this.customer.deleteFavorite(modelId, user); }
  @Get('orders') orders(@CurrentUser() user: RequestPrincipal, @Query() query: PaginationQueryDto) { return this.customer.orders(user, query.page, query.pageSize); }
  @Get('orders/:id') order(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.customer.order(id, user); }
  @Roles('CUSTOMER') @Patch('orders/:id/payment/cancel') cancelPayment(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.ordersService.cancelPending(id, user); }
  @Roles('CUSTOMER') @Put('orders/:id/appointment') appointment(@Param('id', ParseUUIDPipe) id: string, @Body() body: OrderAppointmentDto, @CurrentUser() user: RequestPrincipal) { return this.ordersService.scheduleAppointment(id, body.startsAt, user); }
  @Post('reviews') createReview(@Body() body: CreateReviewDto, @CurrentUser() user: RequestPrincipal) { return this.customer.createReview(body, user); }
}
