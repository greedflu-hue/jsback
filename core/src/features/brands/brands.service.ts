import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { parseIntId } from '../../common/parse-id.util.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { CreateBrandDto } from './dto/create-brand.dto.js';
import type { UpdateBrandDto } from './dto/update-brand.dto.js';

export interface BrandPlatformOptionDto {
  platform: string;
  isActive: boolean;
}

export interface BrandDto {
  id: number;
  code: string;
  name: string;
  launchDate: string | null;
  isArchived: boolean;
  aliases: string[];
  platforms: BrandPlatformOptionDto[];
}

// Kept for the importer's manual brand picker (importer.service.ts's
// brandOverride) — the same list() result, just the two fields that
// dropdown actually reads.
export interface BrandOptionDto {
  code: string;
  name: string;
}

const brandWithPlatforms = {
  include: { brandPlatforms: true },
} satisfies Prisma.BrandDefaultArgs;
type BrandWithPlatforms = Prisma.BrandGetPayload<typeof brandWithPlatforms>;

@Injectable()
export class BrandsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: { status?: 'active' | 'archived' | 'all' } = {}): Promise<BrandDto[]> {
    const where: Prisma.BrandWhereInput =
      params.status === 'all'
        ? {}
        : { isArchived: params.status === 'archived' };
    const rows = await this.prisma.brand.findMany({
      where,
      orderBy: { name: 'asc' },
      ...brandWithPlatforms,
    });
    return rows.map((r) => this.toDto(r));
  }

  async findOne(id: string): Promise<BrandDto> {
    const brandId = this.parseId(id);
    const row = await this.prisma.brand.findUnique({
      where: { id: brandId },
      ...brandWithPlatforms,
    });
    if (!row) throw new NotFoundException(`Brand ${id} not found`);
    return this.toDto(row);
  }

  async create(dto: CreateBrandDto): Promise<BrandDto> {
    const row = await this.prisma.brand.create({
      data: {
        code: dto.code,
        name: dto.name,
        launchDate: dto.launchDate ? new Date(dto.launchDate) : undefined,
        aliases: dto.aliases ?? [],
        createdAt: new Date(),
        brandPlatforms: dto.platforms?.length
          ? {
              create: dto.platforms.map((p) => ({
                platform: p.platform,
                isActive: p.isActive ?? true,
              })),
            }
          : undefined,
      },
      ...brandWithPlatforms,
    });
    return this.toDto(row);
  }

  async update(id: string, dto: UpdateBrandDto): Promise<BrandDto> {
    const brandId = this.parseId(id);
    await this.findOrThrow(brandId);

    // Platforms are reconciled as a full-replace, not a delta — simpler
    // to reason about than diffing, and the frontend always sends the
    // complete desired list (a checkbox list, not an add/remove form).
    // No $transaction: nothing else in this codebase wraps sequential
    // Prisma calls that way (see importer/creators-upsert.service.ts for
    // the same sequential-calls habit), and a partial failure here just
    // means a retry, not a half-written row visible to anyone else.
    if (dto.platforms !== undefined) {
      await this.prisma.brandPlatform.deleteMany({ where: { brandId } });
      if (dto.platforms.length > 0) {
        await this.prisma.brandPlatform.createMany({
          data: dto.platforms.map((p) => ({
            brandId,
            platform: p.platform,
            isActive: p.isActive ?? true,
          })),
        });
      }
    }

    const row = await this.prisma.brand.update({
      where: { id: brandId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.launchDate !== undefined
          ? { launchDate: new Date(dto.launchDate) }
          : {}),
        ...(dto.aliases !== undefined ? { aliases: dto.aliases } : {}),
      },
      ...brandWithPlatforms,
    });
    return this.toDto(row);
  }

  // Soft-delete via the existing isArchived flag — same shape as
  // promotion-campaigns.service.ts's remove().
  async archive(id: string): Promise<void> {
    const brandId = this.parseId(id);
    await this.findOrThrow(brandId);
    await this.prisma.brand.update({
      where: { id: brandId },
      data: { isArchived: true },
    });
  }

  async unarchive(id: string): Promise<void> {
    const brandId = this.parseId(id);
    await this.findOrThrow(brandId);
    await this.prisma.brand.update({
      where: { id: brandId },
      data: { isArchived: false },
    });
  }

  private async findOrThrow(id: number): Promise<void> {
    const row = await this.prisma.brand.findUnique({ where: { id } });
    if (!row) throw new NotFoundException(`Brand ${id} not found`);
  }

  private parseId(id: string): number {
    return parseIntId(id, 'brand');
  }

  private toDto(row: BrandWithPlatforms): BrandDto {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      launchDate: row.launchDate
        ? row.launchDate.toISOString().slice(0, 10)
        : null,
      isArchived: row.isArchived,
      aliases: row.aliases,
      platforms: row.brandPlatforms.map((p) => ({
        platform: p.platform,
        isActive: p.isActive,
      })),
    };
  }
}
