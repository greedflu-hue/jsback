import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { parseBigIntId } from '../../common/parse-id.util.js';
import type { PlatformCode, Prisma } from '../../generated/prisma/client.js';
import type { CreatePromotionCampaignDto } from './dto/create-promotion-campaign.dto.js';
import type { UpdatePromotionCampaignDto } from './dto/update-promotion-campaign.dto.js';

export interface PromotionCampaignDto {
  id: string;
  brand: string;
  campaignName: string;
  platform: string | null;
  promoDate: string | null;
  promoDateEnd: string | null;
  timeSlot: string | null;
  discountDetail: string | null;
  minSpend: number | null;
  maxCap: number | null;
  promoType: string | null;
  qty: number | null;
  details: string | null;
  // Results, entered once the promo has actually run — see
  // UpdatePromotionCampaignDto's comment.
  totalGmv: number | null;
  totalUsed: number | null;
  totalDiscountAmt: number | null;
  totalOrders: number | null;
  // Free-text note entered alongside results — see the Prisma model's own
  // comment on how this differs from discountDetail/`details`.
  remarks: string | null;
  // Set automatically from the authenticated request on every create/
  // update (see create()/update() below) — never sent by the client.
  updatedBy: string | null;
  updatedAt: string | null;
}

// DTO platform values are the display-cased strings the frontend already
// uses (PROMOTION_PLATFORMS) — PlatformCode is lowercase and also covers
// codes (offline/meta/unknown) that don't apply to a promotion, hence the
// explicit map rather than a blind .toLowerCase().
const PLATFORM_TO_CODE: Record<string, PlatformCode> = {
  Shopee: 'shopee',
  TikTok: 'tiktok',
  Lazada: 'lazada',
};
const CODE_TO_PLATFORM: Record<string, string> = {
  shopee: 'Shopee',
  tiktok: 'TikTok',
  lazada: 'Lazada',
};

@Injectable()
export class PromotionCampaignsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    brandCode?: string;
    date?: string;
    startDate?: string;
    endDate?: string;
    page: number;
    limit: number;
  }): Promise<PaginatedResult<PromotionCampaignDto>> {
    // Two callers share this endpoint (2026-09-11): a future "Promotion
    // of the Day" daily view (`date`, a single point) and the Promotion
    // Campaigns management page's month-browse (`startDate`/`endDate`, a
    // range — the page fetches everything overlapping the picked month
    // and filters further client-side). `date` collapses to
    // rangeStart === rangeEnd === date, so both are really the same
    // range-overlap query underneath. Neither given at all → no date
    // filter, every non-deleted campaign ("browse everything", the
    // management page's own default).
    //
    // A multi-day promo (promoDateEnd) has to keep showing up on every
    // day it overlaps the requested range, not just the day it was
    // entered. promoDateEnd null means single-day; that branch requires
    // promoDate >= rangeStart rather than an unconditional match, or a
    // single-day promo would wrongly keep matching every later date
    // forever (this collapses to promoDate === date exactly in the
    // single-point case, since promoDate <= rangeEnd is enforced below
    // too).
    const rangeStart = params.date ?? params.startDate;
    const rangeEnd = params.date ?? params.endDate;
    const where: Prisma.PromotionCampaignWhereInput = { isDeleted: false };
    if (rangeEnd) where.promoDate = { lte: new Date(rangeEnd) };
    if (rangeStart) {
      const start = new Date(rangeStart);
      where.OR = [
        { promoDateEnd: { gte: start } },
        { promoDateEnd: null, promoDate: { gte: start } },
      ];
    }
    if (params.brandCode) where.brand = { code: params.brandCode };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.promotionCampaign.findMany({
        where,
        include: {
          brand: { select: { code: true } },
          updater: { select: { fullName: true } },
        },
        // id tiebreak keeps page boundaries stable when createdAt ties.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.promotionCampaign.count({ where }),
    ]);

    return new PaginatedResult(
      rows.map((r) => this.toDto(r)),
      total,
      params.page,
      params.limit,
    );
  }

  // Used by the "View" action on a past promotion in the list — those
  // rows are already in hand from list(), but a detail view/deep link
  // still needs to fetch one on its own.
  async findOne(id: string): Promise<PromotionCampaignDto> {
    const promotionId = this.parseId(id);
    const row = await this.prisma.promotionCampaign.findUnique({
      where: { id: promotionId },
      include: {
        brand: { select: { code: true } },
        updater: { select: { fullName: true } },
      },
    });
    if (!row || row.isDeleted) {
      throw new NotFoundException(`Promotion campaign ${id} not found`);
    }
    return this.toDto(row);
  }

  async create(
    dto: CreatePromotionCampaignDto,
    userId: string,
  ): Promise<PromotionCampaignDto> {
    const brandId = await this.resolveBrandId(dto.brand);

    const row = await this.prisma.promotionCampaign.create({
      data: {
        brandId,
        campaignName: dto.campaignName,
        platform: dto.platform ? PLATFORM_TO_CODE[dto.platform] : undefined,
        promoDate: new Date(dto.promoDate),
        promoDateEnd: dto.promoDateEnd ? new Date(dto.promoDateEnd) : undefined,
        timeSlot: dto.timeSlot,
        discountDetail: dto.discountDetail,
        minSpend: dto.minSpend,
        maxCap: dto.maxCap,
        promoType: dto.promoType,
        qty: dto.qty,
        details: dto.details,
        enteredBy: userId,
        // Also stamp updatedBy so "Updated By" shows who saved it from the
        // start, matching the importer, rather than "—" until a first edit.
        updatedBy: userId,
        createdAt: new Date(),
      },
      include: {
        brand: { select: { code: true } },
        updater: { select: { fullName: true } },
      },
    });
    return this.toDto(row);
  }

  async update(
    id: string,
    dto: UpdatePromotionCampaignDto,
    userId: string,
  ): Promise<PromotionCampaignDto> {
    const promotionId = this.parseId(id);
    await this.findOrThrow(promotionId);

    const brandId = dto.brand
      ? await this.resolveBrandId(dto.brand)
      : undefined;

    const row = await this.prisma.promotionCampaign.update({
      where: { id: promotionId },
      data: {
        ...(brandId !== undefined ? { brandId } : {}),
        ...(dto.campaignName !== undefined
          ? { campaignName: dto.campaignName }
          : {}),
        ...(dto.platform !== undefined
          ? { platform: PLATFORM_TO_CODE[dto.platform] }
          : {}),
        ...(dto.promoDate !== undefined
          ? { promoDate: new Date(dto.promoDate) }
          : {}),
        ...(dto.promoDateEnd !== undefined
          ? { promoDateEnd: new Date(dto.promoDateEnd) }
          : {}),
        ...(dto.timeSlot !== undefined ? { timeSlot: dto.timeSlot } : {}),
        ...(dto.discountDetail !== undefined
          ? { discountDetail: dto.discountDetail }
          : {}),
        ...(dto.minSpend !== undefined ? { minSpend: dto.minSpend } : {}),
        ...(dto.maxCap !== undefined ? { maxCap: dto.maxCap } : {}),
        ...(dto.promoType !== undefined ? { promoType: dto.promoType } : {}),
        ...(dto.qty !== undefined ? { qty: dto.qty } : {}),
        ...(dto.details !== undefined ? { details: dto.details } : {}),
        ...(dto.totalGmv !== undefined ? { totalGmv: dto.totalGmv } : {}),
        ...(dto.totalUsed !== undefined ? { totalUsed: dto.totalUsed } : {}),
        ...(dto.totalDiscountAmt !== undefined
          ? { totalDiscountAmt: dto.totalDiscountAmt }
          : {}),
        ...(dto.totalOrders !== undefined
          ? { totalOrders: dto.totalOrders }
          : {}),
        ...(dto.remarks !== undefined ? { remarks: dto.remarks } : {}),
        updatedBy: userId,
        updatedAt: new Date(),
      },
      include: {
        brand: { select: { code: true } },
        updater: { select: { fullName: true } },
      },
    });
    return this.toDto(row);
  }

  // Soft delete — the design doc calls this table Hard-delete-only
  // (Delete reserved for mistaken entries, real cancellation goes through
  // `status` instead), but `status`'s meaning is still an open question
  // (see jsw-sales-ops/docs/BACKEND_PLAN.md "วันที่ 8"), so there's currently no way to
  // cancel a promo without Delete. Soft-deleting is a stopgap until
  // `status` ships, so a mis-click doesn't lose the row for good.
  async remove(id: string, userId: string): Promise<void> {
    const promotionId = this.parseId(id);
    await this.findOrThrow(promotionId);
    await this.prisma.promotionCampaign.update({
      where: { id: promotionId },
      data: { isDeleted: true, updatedBy: userId, updatedAt: new Date() },
    });
  }

  private async resolveBrandId(code: string): Promise<number> {
    const brand = await this.prisma.brand.findUnique({ where: { code } });
    if (!brand) throw new BadRequestException(`Unknown brand code: ${code}`);
    return brand.id;
  }

  private async findOrThrow(id: bigint): Promise<void> {
    const row = await this.prisma.promotionCampaign.findUnique({
      where: { id },
    });
    if (!row || row.isDeleted) {
      throw new NotFoundException(`Promotion campaign ${id} not found`);
    }
  }

  private parseId(id: string): bigint {
    return parseBigIntId(id, 'promotion campaign');
  }

  private toDto(
    row: Prisma.PromotionCampaignGetPayload<{
      include: {
        brand: { select: { code: true } };
        updater: { select: { fullName: true } };
      };
    }>,
  ): PromotionCampaignDto {
    return {
      id: row.id.toString(),
      brand: row.brand.code,
      campaignName: row.campaignName,
      platform: row.platform ? (CODE_TO_PLATFORM[row.platform] ?? null) : null,
      promoDate: row.promoDate
        ? row.promoDate.toISOString().slice(0, 10)
        : null,
      promoDateEnd: row.promoDateEnd
        ? row.promoDateEnd.toISOString().slice(0, 10)
        : null,
      timeSlot: row.timeSlot,
      discountDetail: row.discountDetail,
      minSpend: row.minSpend ? Number(row.minSpend) : null,
      maxCap: row.maxCap ? Number(row.maxCap) : null,
      promoType: row.promoType,
      qty: row.qty,
      details: row.details,
      totalGmv: row.totalGmv ? Number(row.totalGmv) : null,
      totalUsed: row.totalUsed ? Number(row.totalUsed) : null,
      totalDiscountAmt: row.totalDiscountAmt
        ? Number(row.totalDiscountAmt)
        : null,
      totalOrders: row.totalOrders,
      remarks: row.remarks,
      updatedBy: row.updater?.fullName ?? null,
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    };
  }
}
