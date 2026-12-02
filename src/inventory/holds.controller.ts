import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { Roles } from '../common/auth/roles.decorator';
import { ConvertHoldToOrderDto, HoldExtendDto, HoldListQueryDto, HoldVehicleDto } from './inventory.dto';
import { InventoryService } from './inventory.service';
@ApiTags('holds') @ApiBearerAuth() @Controller('staff')
export class HoldsController {
  constructor(private readonly inventory: InventoryService) {}
  @Roles('SELLER', 'ADMIN') @Get('holds') list(@Query() query: HoldListQueryDto, @CurrentUser() user: RequestPrincipal) { return this.inventory.listHolds(query, user); }
  @Roles('SELLER', 'ADMIN') @Post('vehicles/:vehicleId/holds') create(@Param('vehicleId', ParseUUIDPipe) id: string, @Body() body: HoldVehicleDto, @CurrentUser() user: RequestPrincipal) { return this.inventory.createHold(id, user, body); }
  @Roles('SELLER', 'ADMIN') @Get('holds/:holdId') byId(@Param('holdId', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.inventory.holdById(id, user); }
  @Roles('ADMIN') @Patch('holds/:holdId/extend') extend(@Param('holdId', ParseUUIDPipe) id: string, @Body() body: HoldExtendDto, @CurrentUser() user: RequestPrincipal) { return this.inventory.extendHold(id, user, body.additionalHours); }
  @Roles('SELLER', 'ADMIN') @Post('holds/:holdId/convert-to-order') convertToOrder(@Param('holdId', ParseUUIDPipe) id: string, @Body() body: ConvertHoldToOrderDto, @CurrentUser() user: RequestPrincipal) { return this.inventory.convertHoldToOrder(id, user, body); }
  @Roles('SELLER', 'ADMIN') @Delete('holds/:holdId') release(@Param('holdId', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.inventory.releaseHold(id, user); }
}
