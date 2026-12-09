import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma, PlatformCode } from '../../generated/prisma/client.js';

export interface OfficialLiveSessionDto {
  id: string;
  brand: string;
  platform: string;
  campaign: string | null;
  entryDate: string;
  // Both null together means the slot is booked but the time hasn't been
  // filled in on the sheet yet — entryDate is still the real date.
  startedAt: string | null;
  endedAt: string | null;
  mcName: string | null;
  mcCost: number | null;
  status: string;
  revenue: number | null;
  viewers: number | null;
  avgViewDurationSec: number | null;
  commentRate: number | null;
  tapThroughRate: number | null;
  tapThroughRatePreview: number | null;
  orderRate: number | null;
  remarks: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

@Injectable()
export class OfficialLiveService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    brandCode?: string;
    platform?: string;
    startDate?: string;
    endDate?: string;
  }): Promise<OfficialLiveSessionDto[]> {
    const where: Prisma.OfficialLiveSessionWhereInput = { isDeleted: false };
    if (params.brandCode) where.brand = { code: params.brandCode };
    if (params.platform) where.platform = params.platform as PlatformCode;
    if (params.startDate || params.endDate) {
      // entryDate, not startedAt — startedAt is null for a booked-but-
      // no-time-yet row, and a startedAt-based range filter would
      // silently exclude those from every date-scoped view.
      where.entryDate = {};
      if (params.startDate) where.entryDate.gte = new Date(params.startDate);
      if (params.endDate) where.entryDate.lte = new Date(params.endDate);
    }

    const rows = await this.prisma.officialLiveSession.findMany({
      where,
      include: {
        brand: { select: { code: true } },
        updater: { select: { fullName: true } },
      },
      orderBy: { entryDate: 'desc' },
    });

    return rows.map((r) => ({
      id: r.id.toString(),
      brand: r.brand.code,
      platform: r.platform,
      campaign: r.campaign,
      entryDate: r.entryDate.toISOString().slice(0, 10),
      startedAt: r.startedAt ? r.startedAt.toISOString() : null,
      endedAt: r.endedAt ? r.endedAt.toISOString() : null,
      mcName: r.mcName,
      mcCost: r.mcCost ? Number(r.mcCost) : null,
      status: r.status,
      revenue: r.revenue ? Number(r.revenue) : null,
      viewers: r.viewers,
      avgViewDurationSec: r.avgViewDurationSec,
      commentRate: r.commentRate ? Number(r.commentRate) : null,
      tapThroughRate: r.tapThroughRate ? Number(r.tapThroughRate) : null,
      tapThroughRatePreview: r.tapThroughRatePreview
        ? Number(r.tapThroughRatePreview)
        : null,
      orderRate: r.orderRate ? Number(r.orderRate) : null,
      remarks: r.remarks,
      updatedBy: r.updater?.fullName ?? null,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    }));
  }
}
