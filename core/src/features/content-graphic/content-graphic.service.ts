import { Injectable } from '@nestjs/common';
import { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma, ContentPlatformCode } from '../../generated/prisma/client.js';

const RESULTS_30D_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface ContentGraphicDto {
  id: string;
  brand: string;
  postDate: string;
  campaign: string | null;
  contentName: string | null;
  contentType: string | null;
  contentPillar: string | null;
  format: string | null;
  platform: string | null;
  postLink: string | null;
  status: string | null;
  remarks: string | null;
  hasAds: boolean;
  views: string | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
  views30d: string | null;
  likes30d: number | null;
  comments30d: number | null;
  saves30d: number | null;
  shares30d: number | null;
  results30dAt: string | null;
  // postDate + 30 days — lets the frontend show "not due yet" instead of
  // treating a still-empty *30d field as a genuinely missing result.
  resultsUnlockAt: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

@Injectable()
export class ContentGraphicService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    brandCode?: string;
    platform?: string;
    startDate?: string;
    endDate?: string;
    page: number;
    limit: number;
  }): Promise<PaginatedResult<ContentGraphicDto>> {
    const where: Prisma.ContentPostWhereInput = { isDeleted: false };
    if (params.brandCode) where.brand = { code: params.brandCode };
    if (params.platform) where.platform = params.platform as ContentPlatformCode;
    if (params.startDate || params.endDate) {
      where.postDate = {};
      if (params.startDate) where.postDate.gte = new Date(params.startDate);
      if (params.endDate) where.postDate.lte = new Date(params.endDate);
    }

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.contentPost.findMany({
      where,
      include: {
        brand: { select: { code: true } },
        updater: { select: { fullName: true } },
      },
      // id tiebreak keeps page boundaries stable when postDate ties.
      orderBy: [{ postDate: 'desc' }, { id: 'desc' }],
      skip: (params.page - 1) * params.limit,
      take: params.limit,
    }),
      this.prisma.contentPost.count({ where }),
    ]);

    const data = rows.map((r) => ({
      id: r.id.toString(),
      brand: r.brand.code,
      postDate: r.postDate.toISOString().slice(0, 10),
      campaign: r.campaign,
      contentName: r.contentName,
      contentType: r.contentType,
      contentPillar: r.contentPillar,
      format: r.format,
      platform: r.platform,
      postLink: r.postLink,
      status: r.status,
      remarks: r.remarks,
      hasAds: r.hasAds,
      views: r.views !== null ? r.views.toString() : null,
      likes: r.likes,
      comments: r.comments,
      saves: r.saves,
      shares: r.shares,
      views30d: r.views30d !== null ? r.views30d.toString() : null,
      likes30d: r.likes30d,
      comments30d: r.comments30d,
      saves30d: r.saves30d,
      shares30d: r.shares30d,
      results30dAt: r.results30dAt ? r.results30dAt.toISOString() : null,
      resultsUnlockAt: new Date(r.postDate.getTime() + RESULTS_30D_WINDOW_MS).toISOString(),
      updatedBy: r.updater?.fullName ?? null,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    }));
    return new PaginatedResult(data, total, params.page, params.limit);
  }
}
