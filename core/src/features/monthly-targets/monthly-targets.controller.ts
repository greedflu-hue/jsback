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
  Req,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../../common/auth/jwt-verify.guard.js';
import { CurrentUserService } from '../../common/auth/current-user.service.js';
import { CreateMonthlyTargetDto } from './dto/create-monthly-target.dto.js';
import { ListMonthlyTargetsDto } from './dto/list-monthly-targets.dto.js';
import { UpdateMonthlyTargetDto } from './dto/update-monthly-target.dto.js';
import {
  MonthlyTargetsService,
  type MonthlyTargetDto,
} from './monthly-targets.service.js';

@Controller('monthly-targets')
export class MonthlyTargetsController {
  constructor(
    private readonly monthlyTargets: MonthlyTargetsService,
    private readonly currentUser: CurrentUserService,
  ) {}

  @Get()
  list(@Query() query: ListMonthlyTargetsDto): Promise<MonthlyTargetDto[]> {
    return this.monthlyTargets.list({
      brandCode: query.brand,
      periodMonth: query.periodMonth,
    });
  }

  @Post()
  async create(
    @Body() body: CreateMonthlyTargetDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<MonthlyTargetDto> {
    const userId = await this.currentUser.resolveId(request);
    return this.monthlyTargets.create(body, userId);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: UpdateMonthlyTargetDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<MonthlyTargetDto> {
    const userId = await this.currentUser.resolveId(request);
    return this.monthlyTargets.update(id, body, userId);
  }

  // Soft delete — see service comment.
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const userId = await this.currentUser.resolveId(request);
    return this.monthlyTargets.remove(id, userId);
  }
}
