import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { ApprovalsController } from './approvals.controller';
import { CrmController } from './crm.controller';
import { StaffRepository } from './staff.repository';
import { StaffService } from './staff.service';
import { InventoryModule } from '../inventory/inventory.module';
@Module({ imports: [InventoryModule], controllers: [AdminController, ApprovalsController, CrmController], providers: [StaffRepository, StaffService] })
export class StaffModule {}
