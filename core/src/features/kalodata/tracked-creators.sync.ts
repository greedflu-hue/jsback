import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  KalodataCreditException,
  KalodataService,
} from './kalodata.service.js';
import { dailyKey, nextSyncAt, resolveRange } from './kalodata-period.js';

@Injectable()
export class TrackedCreatorsSync
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(TrackedCreatorsSync.name);
  private timer?: ReturnType<typeof setInterval>;
  private active?: Promise<void>;
  private readonly shutdown = new AbortController();
  constructor(
    private readonly prisma: PrismaService,
    private readonly kalodata: KalodataService,
  ) {}

  onApplicationBootstrap() {
    this.launch(this.recover().then(() => this.tick()));
    this.timer = setInterval(() => {
      if (!this.active) this.launch(this.tick());
    }, 60_000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    this.shutdown.abort();
    clearInterval(this.timer);
    await this.active;
  }
  private launch(work: Promise<void>) {
    const task = work
      .catch(() => this.logger.error('Kalodata sync could not complete'))
      .finally(() => {
        if (this.active === task) this.active = undefined;
      });
    this.active = task;
  }
  async settings() {
    const settings = await this.prisma.kalodataSettings.upsert({
      where: { id: 1 },
      create: { id: 1 },
      update: {},
    });
    const run = settings.activeRunId
      ? await this.run(settings.activeRunId)
      : null;
    const published = settings.publishedRunId
      ? await this.run(settings.publishedRunId)
      : null;
    const count = await this.prisma.kalodataTrackedCreator.count();
    return {
      ...settings,
      date_range: settings.dateRange,
      region: 'TH',
      language: 'th-TH',
      currency: 'THB',
      activeRun: run,
      publishedRun: published,
      nextSyncAt: nextSyncAt(),
      creatorCount: count,
      estimates: {
        monthlyCredits: count * 3.1,
        periodChangeCredits: count * 0.1,
        monthlyBudget: 150,
        assumedCreditsPerRequest: 0.1,
      },
    };
  }
  async run(id: string) {
    const run = await this.prisma.kalodataSyncRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('Kalodata sync run not found');
    return run;
  }
  async changePeriod(dateRange: string, revision: number) {
    const settings = await this.prisma.kalodataSettings.findUniqueOrThrow({
      where: { id: 1 },
    });
    if (settings.revision !== revision || settings.activeRunId)
      throw new ConflictException(
        'Reload settings or wait for the current sync to finish',
      );
    if (settings.dateRange === dateRange)
      return { runId: null, settings: await this.settings() };
    const run = await this.createRun('period', dateRange, revision);
    this.launch(this.execute(run.id));
    return { runId: run.id };
  }
  async tick(now = new Date()) {
    if (this.shutdown.signal.aborted) return;
    const key = dailyKey(now);
    if (
      await this.prisma.kalodataSyncRun.findUnique({ where: { dailyKey: key } })
    )
      return;
    const settings = await this.prisma.kalodataSettings.findUniqueOrThrow({
      where: { id: 1 },
    });
    if (settings.activeRunId) return;
    try {
      const run = await this.createRun(
        'daily',
        settings.dateRange,
        settings.revision,
        key,
        now,
      );
      await this.execute(run.id);
    } catch (error) {
      if (
        error instanceof ConflictException ||
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002')
      )
        return;
      throw error;
    }
  }
  private async createRun(
    kind: string,
    dateRange: string,
    revision: number,
    key?: string,
    now = new Date(),
  ) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.kalodataSettings.updateMany({
        where: { id: 1, revision, activeRunId: null },
        data: { revision: { increment: 1 } },
      });
      if (!locked.count)
        throw new ConflictException('A Kalodata sync is already running');
      const rows = await tx.kalodataTrackedCreator.findMany();
      const run = await tx.kalodataSyncRun.create({
        data: {
          kind,
          dailyKey: key,
          dateRange,
          resolvedRange: resolveRange(dateRange, now),
          revision: revision + 1,
          total: rows.length,
          items: {
            create: rows.map((row) => ({
              creatorId: row.id,
              tiktokId: row.creatorId,
              revision: row.revision,
            })),
          },
        },
      });
      await tx.kalodataSettings.update({
        where: { id: 1 },
        data: { activeRunId: run.id, dateRange },
      });
      return run;
    });
  }
  private async recover() {
    await this.prisma.kalodataSettings.upsert({
      where: { id: 1 },
      create: { id: 1 },
      update: {},
    });
    const settings = await this.prisma.kalodataSettings.findUniqueOrThrow({
      where: { id: 1 },
    });
    if (!settings.activeRunId) return;
    // Persisted attempts are never repeated after an interrupted process.
    await this.prisma.kalodataSyncItem.updateMany({
      where: {
        runId: settings.activeRunId,
        status: { in: ['pending', 'fetching'] },
      },
      data: { status: 'error' },
    });
    await this.publish(settings.activeRunId, 'Interrupted by restart');
  }
  private async execute(id: string) {
    let errorMessage: string | undefined;
    try {
      const run = await this.run(id);
      const items = await this.prisma.kalodataSyncItem.findMany({
        where: { runId: id },
        orderBy: { creatorId: 'asc' },
      });
      for (
        let i = 0;
        i < items.length && !errorMessage && !this.shutdown.signal.aborted;
        i += 10
      ) {
        const outcomes = await Promise.allSettled(
          items.slice(i, i + 10).map(async (item) => {
            if (errorMessage || this.shutdown.signal.aborted) return;
            await this.prisma.kalodataSyncItem.update({
              where: {
                runId_creatorId: { runId: id, creatorId: item.creatorId },
              },
              data: { status: 'fetching' },
            });
            try {
              const data = await this.kalodata.getCreatorDetail(
                {
                  creator_id: item.tiktokId,
                  region: 'TH',
                  language: 'th-TH',
                  currency: 'THB',
                  date_range: run.resolvedRange,
                },
                this.shutdown.signal,
              );
              await this.prisma.kalodataSyncItem.update({
                where: {
                  runId_creatorId: { runId: id, creatorId: item.creatorId },
                },
                data: { status: 'ok', data, fetchedAt: new Date() },
              });
            } catch (error) {
              if (error instanceof KalodataCreditException)
                errorMessage = 'KALODATA_INSUFFICIENT_CREDIT';
              await this.prisma.kalodataSyncItem.update({
                where: {
                  runId_creatorId: { runId: id, creatorId: item.creatorId },
                },
                data: { status: 'error' },
              });
            }
          }),
        );
        if (outcomes.some((outcome) => outcome.status === 'rejected')) {
          errorMessage ??= 'SYNC_FAILED';
        }
        const succeeded = await this.prisma.kalodataSyncItem.count({
          where: { runId: id, status: 'ok' },
        });
        const failed = await this.prisma.kalodataSyncItem.count({
          where: { runId: id, status: 'error' },
        });
        await this.prisma.kalodataSyncRun.update({
          where: { id },
          data: { succeeded, failed, error: errorMessage },
        });
      }
    } catch (error) {
      errorMessage =
        error instanceof KalodataCreditException
          ? 'KALODATA_INSUFFICIENT_CREDIT'
          : 'SYNC_FAILED';
    }
    if (this.shutdown.signal.aborted) errorMessage = 'Interrupted by shutdown';
    await this.publish(id, errorMessage);
  }
  private async publish(id: string, error?: string) {
    await this.prisma.$transaction(
      async (tx) => {
        const settings = await tx.kalodataSettings.findUniqueOrThrow({
          where: { id: 1 },
        });
        const run = await tx.kalodataSyncRun.findUniqueOrThrow({
          where: { id },
        });
        if (settings.activeRunId !== id || settings.revision !== run.revision)
          return;
        const items = await tx.kalodataSyncItem.findMany({
          where: { runId: id },
        });
        let succeeded = 0;
        for (const item of items) {
          const ok =
            item.status === 'ok' &&
            item.data !== null &&
            item.fetchedAt !== null;
          const result = await tx.kalodataTrackedCreator.updateMany({
            where: { id: item.creatorId, revision: item.revision },
            data: ok
              ? {
                  data: item.data as Prisma.InputJsonObject,
                  lastSyncedAt: item.fetchedAt!,
                  syncStatus: 'ok',
                  region: 'TH',
                  language: 'th-TH',
                  currency: 'THB',
                  dateRange: run.dateRange,
                  resolvedRange: run.resolvedRange,
                  publishedRunId: id,
                  revision: { increment: 1 },
                }
              : { syncStatus: 'error' },
          });
          if (ok && result.count) succeeded++;
        }
        await tx.kalodataSyncRun.update({
          where: { id },
          data: {
            succeeded,
            failed: run.total - succeeded,
            status: error || succeeded < run.total ? 'partial' : 'completed',
            error: error ?? null,
            finishedAt: new Date(),
          },
        });
        await tx.kalodataSettings.update({
          where: { id: 1 },
          data: { activeRunId: null, publishedRunId: id },
        });
        await tx.kalodataSyncItem.deleteMany({ where: { runId: id } });
      },
      { timeout: 30_000 },
    );
  }
}
