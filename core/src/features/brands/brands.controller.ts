import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { BrandsService, type BrandDto } from './brands.service.js';
import { CreateBrandDto } from './dto/create-brand.dto.js';
import { UpdateBrandDto } from './dto/update-brand.dto.js';
import { ListBrandsQueryDto } from './dto/list-brands-query.dto.js';

@Controller('brands')
export class BrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Get()
  list(@Query() query: ListBrandsQueryDto): Promise<BrandDto[]> {
    return this.brands.list({ status: query.status });
  }

  @Get(':id')
  findOne(@Param('id') id: string): Promise<BrandDto> {
    return this.brands.findOne(id);
  }

  @Post()
  create(@Body() body: CreateBrandDto): Promise<BrandDto> {
    return this.brands.create(body);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() body: UpdateBrandDto,
  ): Promise<BrandDto> {
    return this.brands.update(id, body);
  }

  // Archive (isArchived = true), not a hard delete — see
  // brands.service.ts's archive() comment.
  @Delete(':id')
  @HttpCode(204)
  archive(@Param('id') id: string): Promise<void> {
    return this.brands.archive(id);
  }

  @Patch(':id/unarchive')
  @HttpCode(204)
  unarchive(@Param('id') id: string): Promise<void> {
    return this.brands.unarchive(id);
  }
}
