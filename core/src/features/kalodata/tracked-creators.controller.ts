import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import {
  AddTrackedCreatorDto,
  UpdateCreatorPeriodDto,
} from './dto/creator-detail.dto.js';
import { TrackedCreatorsService } from './tracked-creators.service.js';

@Controller('kalodata/tracked-creators')
export class TrackedCreatorsController {
  constructor(private readonly trackedCreators: TrackedCreatorsService) {}

  @Get()
  list(@Query() query: PaginationQueryDto) {
    return this.trackedCreators.list(query);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('admin')
  add(@Body() body: AddTrackedCreatorDto) {
    return this.trackedCreators.add(body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(RolesGuard)
  @Roles('admin')
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.trackedCreators.remove(id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('admin')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCreatorPeriodDto,
  ) {
    return this.trackedCreators.updatePeriod(id, body.date_range);
  }
}
