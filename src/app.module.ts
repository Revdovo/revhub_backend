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

@Module({
  imports: [ConfigModule, SupabaseModule, AuthModule, HealthModule, AuthFeatureModule, CatalogModule, InventoryModule, CustomerModule, OrdersModule, StaffModule],
})
export class AppModule {}
