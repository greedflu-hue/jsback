import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import type { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import {
  Prisma,
  type KalodataTrackedCreator,
} from '../../generated/prisma/client.js';
import type { AddTrackedCreatorDto } from './dto/creator-detail.dto.js';
import { KalodataService } from './kalodata.service.js';
import { resolveRange } from './kalodata-period.js';
import { analyse } from './kalodata-ranking.js';

function toResponse(row: KalodataTrackedCreator) {
  return {
    id: row.id,
    creator_id: row.creatorId,
    region: row.region,
    language: row.language,
    currency: row.currency,
    date_range: row.dateRange,
    resolvedRange: row.resolvedRange,
    data: row.data,
    lastSyncedAt: row.lastSyncedAt.toISOString(),
    syncStatus: row.syncStatus,
  };
}

@Injectable()
export class TrackedCreatorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kalodata: KalodataService,
  ) {}

  async list({ page, limit }: PaginationQueryDto) {
    const { settings, rows } = await this.prisma.$transaction(
      async (tx) => ({
        settings: await tx.kalodataSettings.findUniqueOrThrow({
          where: { id: 1 },
        }),
        rows: await tx.kalodataTrackedCreator.findMany({
          include: { avatar: { select: { updatedAt: true } } },
        }),
      }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const eligible = (row: KalodataTrackedCreator) =>
      row.region === 'TH' &&
      row.currency === 'THB' &&
      row.resolvedRange !== null &&
      row.publishedRunId === settings.publishedRunId;
    const analysis = analyse(
      rows.map((row) => ({ ...row, eligible: eligible(row) })),
    );
    const ranked = rows.map((row) => ({
      ...toResponse(row),
      eligible: eligible(row),
      ranking: analysis.rankings.get(row.id) ?? null,
      avatarUpdatedAt: row.avatar?.updatedAt.toISOString() ?? null,
    }));
    ranked.sort(
      (a, b) =>
        (b.ranking?.score ?? -1) - (a.ranking?.score ?? -1) ||
        a.creator_id.localeCompare(b.creator_id),
    );
    return {
      ...new PaginatedResult(
        ranked.slice((page - 1) * limit, page * limit),
        rows.length,
        page,
        limit,
      ),
      summary: analysis.summary,
      publishedRunId: settings.publishedRunId,
    };
  }

  async add(request: AddTrackedCreatorDto) {
    const settings = await this.prisma.kalodataSettings.findUniqueOrThrow({
      where: { id: 1 },
    });
    if (settings.activeRunId)
      throw new ConflictException(
        'Wait for the current sync before adding a Creator',
      );
    if (
      (request.region !== undefined && request.region !== 'TH') ||
      (request.language !== undefined && request.language !== 'th-TH') ||
      (request.currency !== undefined && request.currency !== 'THB') ||
      (request.date_range !== undefined &&
        request.date_range !== settings.dateRange)
    )
      throw new BadRequestException(
        'Tracked Creators use the shared Thai market and reporting period',
      );
    if (
      await this.prisma.kalodataTrackedCreator.findUnique({
        where: { creatorId: request.creator_id },
      })
    )
      throw new ConflictException('This Creator is already tracked');
    const published = settings.publishedRunId
      ? await this.prisma.kalodataSyncRun.findUnique({
          where: { id: settings.publishedRunId },
        })
      : null;
    const resolvedRange =
      published?.resolvedRange ?? resolveRange(settings.dateRange);
    const data = await this.kalodata.getCreatorDetail({
      creator_id: request.creator_id,
      region: 'TH',
      language: 'th-TH',
      currency: 'THB',
      date_range: resolvedRange,
    });
    let row: KalodataTrackedCreator;
    try {
      row = await this.prisma.$transaction(async (tx) => {
        const locked = await tx.kalodataSettings.updateMany({
          where: { id: 1, revision: settings.revision, activeRunId: null },
          data: { revision: { increment: 1 } },
        });
        if (!locked.count)
          throw new ConflictException(
            'Settings changed while adding the Creator. Reload and try again.',
          );
        return tx.kalodataTrackedCreator.create({
          data: {
            creatorId: request.creator_id,
            region: 'TH',
            language: 'th-TH',
            currency: 'THB',
            dateRange: settings.dateRange,
            resolvedRange,
            publishedRunId: settings.publishedRunId,
            data,
            lastSyncedAt: new Date(),
          },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException('This Creator is already tracked');
      throw error;
    }
    return toResponse(row);
  }
  async remove(id: string): Promise<void> {
    const { count } = await this.prisma.kalodataTrackedCreator.deleteMany({
      where: { id },
    });
    if (!count) throw new NotFoundException('Tracked Creator not found');
  }
  async updatePeriod(id: string, _dateRange: string): Promise<never> {
    if (
      !(await this.prisma.kalodataTrackedCreator.findUnique({ where: { id } }))
    )
      throw new NotFoundException('Tracked Creator not found');
    throw new BadRequestException(
      'Use PATCH /kalodata/settings to change the shared reporting period',
    );
  }
}
