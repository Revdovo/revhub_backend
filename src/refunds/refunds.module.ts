import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { RefundsController } from './refunds.controller';
@Module({ imports: [PaymentsModule], controllers: [RefundsController] })
export class RefundsModule {}
