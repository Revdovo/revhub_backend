import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { SupabaseModule } from './common/supabase/supabase.module';
import { AuthModule } from './common/auth/auth.module';
import { HealthModule } from './health/health.module';
import { AuthFeatureModule } from './auth/auth.module';
import { CatalogModule } from './catalog/catalog.module';
import { InventoryModule } from './inventory/inventory.module';
import { CustomerModule } from './customer/customer.module';
import { OrdersModule } from './orders/orders.module';
import { StaffModule } from './staff/staff.module';
import { ChatbotModule } from './chatbot/chatbot.module';
import { PaymentsModule } from './payments/payments.module';
import { NotificationsModule } from './notifications/notifications.module';
import { RefundsModule } from './refunds/refunds.module';
import { AnalyticsModule } from './analytics/analytics.module';

@Module({
  imports: [ConfigModule, SupabaseModule, AuthModule, HealthModule, AuthFeatureModule, CatalogModule, InventoryModule, CustomerModule, OrdersModule, StaffModule, ChatbotModule, PaymentsModule, NotificationsModule, RefundsModule, AnalyticsModule],
})
export class AppModule {}
