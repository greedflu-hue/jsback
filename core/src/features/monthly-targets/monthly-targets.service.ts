import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { parseBigIntId } from '../../common/parse-id.util.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { isUniqueConstraintError } from '../importer/upsert-helpers.js';
import type { CreateMonthlyTargetDto } from './dto/create-monthly-target.dto.js';
import type { UpdateMonthlyTargetDto } from './dto/update-monthly-target.dto.js';

export interface MonthlyTargetDto {
  id: string;
  brand: string;
  periodMonth: string;
  revenueTarget: number;
  kolCountTarget: number | null;
  mktBudgetPlanned: number | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

@Injectable()
export class MonthlyTargetsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    brandCode?: string;
    periodMonth?: string;
  }): Promise<MonthlyTargetDto[]> {
    const where: Prisma.MonthlyTargetWhereInput = { isDeleted: false };
    if (params.brandCode) where.brand = { code: params.brandCode };
    if (params.periodMonth)
      where.periodMonth = toFirstOfMonth(params.periodMonth);

    const rows = await this.prisma.monthlyTarget.findMany({
      where,
      include: { brand: { select: { code: true } }, updater: { select: { fullName: true } } },
      orderBy: [{ periodMonth: 'desc' }, { brand: { code: 'asc' } }],
    });
    return rows.map((r) => this.toDto(r));
  }

  async create(
    dto: CreateMonthlyTargetDto,
    userId: string,
  ): Promise<MonthlyTargetDto> {
    const brandId = await this.resolveBrandId(dto.brand);

    try {
      const row = await this.prisma.monthlyTarget.create({
        data: {
          brandId,
          periodMonth: toFirstOfMonth(dto.periodMonth),
          revenueTarget: dto.revenueTarget,
          kolCountTarget: dto.kolCountTarget,
          mktBudgetPlanned: dto.mktBudgetPlanned,
          createdBy: userId,
          createdAt: new Date(),
        },
        include: { brand: { select: { code: true } }, updater: { select: { fullName: true } } },
      });
      return this.toDto(row);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException(
          `A target for ${dto.brand} in ${dto.periodMonth.slice(0, 7)} already exists — edit it instead`,
        );
      }
      throw err;
    }
  }

  async update(
    id: string,
    dto: UpdateMonthlyTargetDto,
    userId: string,
  ): Promise<MonthlyTargetDto> {
    const targetId = this.parseId(id);
    await this.findOrThrow(targetId);

    const brandId = dto.brand
      ? await this.resolveBrandId(dto.brand)
      : undefined;

    try {
      const row = await this.prisma.monthlyTarget.update({
        where: { id: targetId },
        data: {
          ...(brandId !== undefined ? { brandId } : {}),
          ...(dto.periodMonth !== undefined
            ? { periodMonth: toFirstOfMonth(dto.periodMonth) }
            : {}),
          ...(dto.revenueTarget !== undefined
            ? { revenueTarget: dto.revenueTarget }
            : {}),
          ...(dto.kolCountTarget !== undefined
            ? { kolCountTarget: dto.kolCountTarget }
            : {}),
          ...(dto.mktBudgetPlanned !== undefined
            ? { mktBudgetPlanned: dto.mktBudgetPlanned }
            : {}),
          updatedBy: userId,
          updatedAt: new Date(),
        },
        include: { brand: { select: { code: true } }, updater: { select: { fullName: true } } },
      });
      return this.toDto(row);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException(
          'A target for that brand and month already exists — edit that one instead',
        );
      }
      throw err;
    }
  }

  // Soft delete, same convention as promotion_campaigns — a mis-click on
  // Delete shouldn't lose the row for good.
  async remove(id: string, userId: string): Promise<void> {
    const targetId = this.parseId(id);
    await this.findOrThrow(targetId);
    await this.prisma.monthlyTarget.update({
      where: { id: targetId },
      data: { isDeleted: true, updatedBy: userId, updatedAt: new Date() },
    });
  }

  private async resolveBrandId(code: string): Promise<number> {
    const brand = await this.prisma.brand.findUnique({ where: { code } });
    if (!brand) throw new BadRequestException(`Unknown brand code: ${code}`);
    return brand.id;
  }

  private async findOrThrow(id: bigint): Promise<void> {
    const row = await this.prisma.monthlyTarget.findUnique({ where: { id } });
    if (!row || row.isDeleted) {
      throw new NotFoundException(`Monthly target ${id} not found`);
    }
  }

  private parseId(id: string): bigint {
    return parseBigIntId(id, 'monthly target');
  }

  private toDto(
    row: Prisma.MonthlyTargetGetPayload<{
      include: { brand: { select: { code: true } }, updater: { select: { fullName: true } } };
    }>,
  ): MonthlyTargetDto {
    return {
      id: row.id.toString(),
      brand: row.brand.code,
      periodMonth: row.periodMonth.toISOString().slice(0, 10),
      revenueTarget: Number(row.revenueTarget),
      kolCountTarget: row.kolCountTarget,
      mktBudgetPlanned: row.mktBudgetPlanned
        ? Number(row.mktBudgetPlanned)
        : null,
      updatedBy: row.updater?.fullName ?? null,
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    };
  }
}

// Accepts any day in the month and zeroes it to the 1st — periodMonth is
// a @db.Date with a (brandId, periodMonth) unique index, so "Sep 15" and
// "Sep 1" must collide, not create two rows for the same month.
function toFirstOfMonth(dateStr: string): Date {
  const d = new Date(dateStr);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}
