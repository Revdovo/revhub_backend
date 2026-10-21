import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { HoldsController } from './holds.controller';
import { InventoryRepository } from './inventory.repository';
import { InventoryService } from './inventory.service';
@Module({ controllers: [InventoryController, HoldsController], providers: [InventoryRepository, InventoryService], exports: [InventoryService] })
export class InventoryModule {}
