import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { Roles } from '../common/auth/roles.decorator';
import { StaffService } from './staff.service';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { AdminProductQueryDto, ApprovalDecisionDto, CustomerQueryDto, LeadReassignDto, ProductPatchDto, SettingsPatchDto, StaffCreateDto, StaffPatchDto, VehicleCreateDto, VehiclePatchDto, HandoverDto } from './staff.dto';
import { InventoryQueryDto } from '../inventory/inventory.dto';
import { InventoryService } from '../inventory/inventory.service';
import type { UploadedProductImage } from './uploaded-product-image';
@ApiTags('admin') @ApiBearerAuth() @Controller('admin')
export class AdminController {
  constructor(private readonly staff: StaffService, private readonly inventory: InventoryService) {}
  @Roles('ADMIN') @Get('settings') settings() { return this.staff.settings(); }
  @Roles('ADMIN') @Get('audit') audit(@Query() query: PaginationQueryDto) { return this.staff.audit(query.page, Math.min(query.pageSize, 100)); }
  @Roles('ADMIN') @Get('products/incomplete') incompleteProducts(@Query() query: AdminProductQueryDto) { return this.staff.incompleteProducts(query.q); }
  @Roles('ADMIN') @Get('products') products(@Query() query: AdminProductQueryDto) { return this.staff.productList(query.q); }
  @Roles('ADMIN') @Get('products/:id') product(@Param('id', ParseUUIDPipe) id: string) { return this.staff.product(id); }
  @Roles('ADMIN') @Patch('products/:id') updateProduct(@Param('id', ParseUUIDPipe) id: string, @Body() body: ProductPatchDto, @CurrentUser() user: RequestPrincipal) { return this.staff.updateProduct(user, id, body as Record<string, unknown>); }
  @Roles('ADMIN')
  @Post('products/:id/images')
  @UseInterceptors(FilesInterceptor('files', 6, { limits: { fileSize: 5 * 1024 * 1024, files: 6 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['files'], properties: { files: { type: 'array', items: { type: 'string', format: 'binary' } } } } })
  @ApiOperation({ summary: 'Upload product gallery images' })
  uploadProductImages(@Param('id', ParseUUIDPipe) id: string, @UploadedFiles() files: UploadedProductImage[]) {
    if (!files?.length) throw new BadRequestException('files: Select at least one image.');
    return this.staff.uploadProductImages(id, files);
  }
  @Roles('ADMIN') @Delete('products/:id/images/:imageId') deleteProductImage(@Param('id', ParseUUIDPipe) id: string, @Param('imageId', ParseUUIDPipe) imageId: string) {
    return this.staff.deleteProductImage(id, imageId);
  }
  @Roles('ADMIN') @Get('inventory') inventoryList(@Query() query: InventoryQueryDto) { return this.inventory.list(query); }
  @Roles('ADMIN') @Post('inventory') createVehicle(@Body() body: VehicleCreateDto, @CurrentUser() user: RequestPrincipal) { return this.staff.createVehicle(user, { vin: body.vin, variantId: body.variantId }); }
  @Roles('ADMIN') @Patch('inventory/:id') updateVehicle(@Param('id', ParseUUIDPipe) id: string, @Body() body: VehiclePatchDto, @CurrentUser() user: RequestPrincipal) { return this.staff.updateVehicle(user, id, body as Record<string, unknown>); }
  @Roles('ADMIN') @Delete('inventory/:id') deactivateVehicle(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.staff.deactivateVehicle(user, id); }
  @Roles('ADMIN') @Get('customers') customers(@Query() query: CustomerQueryDto) { return this.staff.customers(query.page, query.pageSize, query.q); }
  @Roles('ADMIN') @Get('customers/:id') customer(@Param('id', ParseUUIDPipe) id: string) { return this.staff.customer(id); }
  @Roles('ADMIN') @Get('staff') staffList() { return this.staff.staffList(); }
  @Roles('ADMIN') @Post('staff') createStaff(@Body() body: StaffCreateDto, @CurrentUser() user: RequestPrincipal) { return this.staff.createStaff(user, body); }
  @Roles('ADMIN') @Patch('staff/:id') updateStaff(@Param('id', ParseUUIDPipe) id: string, @Body() body: StaffPatchDto, @CurrentUser() user: RequestPrincipal) { return this.staff.updateStaff(user, id, body); }
  @Roles('ADMIN') @Post('staff/:id/deactivate') deactivateStaffPost(@Param('id', ParseUUIDPipe) id: string, @Body() body: HandoverDto, @CurrentUser() user: RequestPrincipal) { return this.staff.deactivateStaff(user, id, body.replacementSellerId); }
  @Roles('ADMIN') @Delete('staff/:id') deactivateStaff(@Param('id', ParseUUIDPipe) id: string, @Body() body: HandoverDto, @CurrentUser() user: RequestPrincipal) { return this.staff.deactivateStaff(user, id, body.replacementSellerId); }
  @Roles('ADMIN') @Get('orders') orders(@Query() query: PaginationQueryDto) { return this.staff.orders(query.page, query.pageSize); }
  @Roles('ADMIN') @Patch('settings') updateSettings(@Body() body: SettingsPatchDto, @CurrentUser() user: RequestPrincipal) { return this.staff.updateSettings(user, body); }
}
