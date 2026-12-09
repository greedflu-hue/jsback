import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma, PlatformCode } from '../../generated/prisma/client.js';

export interface AffiliateLiveSessionDto {
  id: string;
  brand: string;
  platform: string;
  campaign: string | null;
  entryDate: string;
  // Both null together means the slot is booked but the time hasn't been
  // filled in on the sheet yet — entryDate is still the real date.
  startedAt: string | null;
  endedAt: string | null;
  isPaid: boolean;
  cost: number | null;
  status: string;
  revenue: number | null;
  viewers: number | null;
  avgViewDurationSec: number | null;
  commentRate: number | null;
  tapThroughRate: number | null;
  orderRate: number | null;
  remarks: string | null;
  // Resolved from the sheet's "MC" column against `creators.accountName`
  // (see upsertAffiliateLive) — null when nothing matched.
  creatorAccountName: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

@Injectable()
export class AffiliateLiveService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    brandCode?: string;
    platform?: string;
    startDate?: string;
    endDate?: string;
  }): Promise<AffiliateLiveSessionDto[]> {
    const where: Prisma.AffiliateLiveSessionWhereInput = { isDeleted: false };
    if (params.brandCode) where.brand = { code: params.brandCode };
    if (params.platform) where.platform = params.platform as PlatformCode;
    if (params.startDate || params.endDate) {
      // entryDate, not startedAt — see official-live.service.ts's list().
      where.entryDate = {};
      if (params.startDate) where.entryDate.gte = new Date(params.startDate);
      if (params.endDate) where.entryDate.lte = new Date(params.endDate);
    }

    const rows = await this.prisma.affiliateLiveSession.findMany({
      where,
      include: {
        brand: { select: { code: true } },
        creator: { select: { accountName: true } },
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
      isPaid: r.isPaid,
      cost: r.cost ? Number(r.cost) : null,
      status: r.status,
      revenue: r.revenue ? Number(r.revenue) : null,
      viewers: r.viewers,
      avgViewDurationSec: r.avgViewDurationSec,
      commentRate: r.commentRate ? Number(r.commentRate) : null,
      tapThroughRate: r.tapThroughRate ? Number(r.tapThroughRate) : null,
      orderRate: r.orderRate ? Number(r.orderRate) : null,
      remarks: r.remarks,
      creatorAccountName: r.creator?.accountName ?? null,
      updatedBy: r.updater?.fullName ?? null,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    }));
  }
}
