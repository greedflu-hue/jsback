import { Injectable } from '@nestjs/common';
import { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

// List/View only, same scope cut as kol-performance (see its own
// module.ts comment) — every field here is already covered by the
// kol_performance Excel import (upsertKolPerformance writes these rows
// alongside the performance entry itself), so there's no separate
// manual-entry flow to build yet.
export interface KolProductShipmentDto {
  id: string;
  brand: string;
  creatorAccountName: string;
  creatorPlatform: string;
  sku: string | null;
  productName: string | null;
  qty: number | null;
  productCost: number | null;
  shipStatus: string;
  shipBy: string | null;
  trackingNo: string | null;
  recipientName: string | null;
  recipientPhone: string | null;
  address: string | null;
  briefLink: string | null;
  shippedAt: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

@Injectable()
export class KolProductShipmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    brandCode?: string;
    shipStatus?: string;
    accountName?: string;
    startDate?: string;
    endDate?: string;
    page: number;
    limit: number;
  }): Promise<PaginatedResult<KolProductShipmentDto>> {
    const where: Prisma.KolProductShipmentWhereInput = { isDeleted: false };
    if (params.shipStatus) {
      where.shipStatus = params.shipStatus as Prisma.EnumShipmentStatusFilter['equals'];
    }
    if (params.brandCode || params.accountName) {
      where.campaign = {
        ...(params.brandCode ? { brand: { code: params.brandCode } } : {}),
        ...(params.accountName
          ? { creator: { accountName: { contains: params.accountName, mode: 'insensitive' } } }
          : {}),
      };
    }
    if (params.startDate || params.endDate) {
      where.shippedAt = {};
      if (params.startDate) where.shippedAt.gte = new Date(params.startDate);
      if (params.endDate) where.shippedAt.lte = new Date(params.endDate);
    }

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.kolProductShipment.findMany({
      where,
      include: {
        updater: { select: { fullName: true } },
        campaign: {
          include: {
            brand: { select: { code: true } },
            creator: { select: { accountName: true, platform: true } },
          },
        },
      },
      // id tiebreak keeps page boundaries stable when shippedAt ties/is null.
      orderBy: [{ shippedAt: 'desc' }, { id: 'desc' }],
      skip: (params.page - 1) * params.limit,
      take: params.limit,
    }),
      this.prisma.kolProductShipment.count({ where }),
    ]);

    const data = rows.map((r) => ({
      id: r.id.toString(),
      brand: r.campaign.brand.code,
      creatorAccountName: r.campaign.creator.accountName,
      creatorPlatform: r.campaign.creator.platform,
      sku: r.sku,
      productName: r.productName,
      qty: r.qty,
      productCost: r.productCost ? Number(r.productCost) : null,
      shipStatus: r.shipStatus,
      shipBy: r.shipBy,
      trackingNo: r.trackingNo,
      recipientName: r.recipientName,
      recipientPhone: r.recipientPhone,
      address: r.address,
      briefLink: r.briefLink,
      shippedAt: r.shippedAt ? r.shippedAt.toISOString() : null,
      updatedBy: r.updater?.fullName ?? null,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    }));
    return new PaginatedResult(data, total, params.page, params.limit);
  }
}
