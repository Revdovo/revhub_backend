import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { CheckoutController } from './checkout.controller';
import { OrdersService } from './orders.service';
@Module({ controllers: [OrdersController, CheckoutController], providers: [OrdersService], exports: [OrdersService] })
export class OrdersModule {}
