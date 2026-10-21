import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/auth/roles.decorator';
import { InventoryQueryDto } from './inventory.dto';
import { InventoryService } from './inventory.service';
@ApiTags('inventory') @ApiBearerAuth() @Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}
  @Roles('SELLER', 'ADMIN') @Get() list(@Query() query: InventoryQueryDto) { return this.inventory.list(query); }
  @Roles('SELLER', 'ADMIN') @Get('vin/:vin') byVin(@Param('vin') vin: string) { return this.inventory.byVin(vin); }
}
