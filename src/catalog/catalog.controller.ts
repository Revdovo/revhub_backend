import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/auth/public.decorator';
import { CatalogQueryDto } from './catalog.dto';
import { CatalogService } from './catalog.service';

@ApiTags('catalog')
@Controller('catalog/models')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}
  @Public() @Get() @ApiOperation({ summary: 'List active catalog models' }) list(@Query() query: CatalogQueryDto) { return this.catalog.list(query); }
  @Public() @Get('checkout-config') @ApiOperation({ summary: 'Get public deposit and temporary hold values' }) checkoutConfig() { return this.catalog.checkoutConfig(); }
  @Public() @Get(':id/reviews') reviews(@Param('id', ParseUUIDPipe) id: string) { return this.catalog.reviews(id); }
  @Public() @Get(':id') @ApiOperation({ summary: 'Get model, variants, images and availability' }) detail(@Param('id', ParseUUIDPipe) id: string) { return this.catalog.detail(id); }
}

