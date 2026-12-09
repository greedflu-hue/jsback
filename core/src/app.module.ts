import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './common/prisma/prisma.module.js';
import { JwtVerifyModule } from './common/auth/jwt-verify.module.js';
import { BrandsModule } from './features/brands/brands.module.js';
import { CreatorsModule } from './features/creators/creators.module.js';
import { MeModule } from './features/me/me.module.js';
import { UsersModule } from './features/users/users.module.js';
import { UserConsumerModule } from './features/user-consumer/user-consumer.module.js';
import { RegistrationsModule } from './features/registrations/registrations.module.js';
import { ImporterModule } from './features/importer/importer.module.js';
import { DailySalesModule } from './features/daily-sales/daily-sales.module.js';
import { OfficialLiveModule } from './features/official-live/official-live.module.js';
import { AffiliateLiveModule } from './features/affiliate-live/affiliate-live.module.js';
import { ContentGraphicModule } from './features/content-graphic/content-graphic.module.js';
import { KolPerformanceModule } from './features/kol-performance/kol-performance.module.js';
import { KolProductShipmentsModule } from './features/kol-product-shipments/kol-product-shipments.module.js';
import { PromotionCampaignsModule } from './features/promotion-campaigns/promotion-campaigns.module.js';
import { MonthlyTargetsModule } from './features/monthly-targets/monthly-targets.module.js';
import { TodayFocusModule } from './features/today-focus/today-focus.module.js';
import { MonthlyReportModule } from './features/monthly-report/monthly-report.module.js';
import { TopPerformersModule } from './features/top-performers/top-performers.module.js';
import { DashboardOverviewModule } from './features/dashboard-overview/dashboard-overview.module.js';
import { KalodataModule } from './features/kalodata/kalodata.module.js';

// Root module — feature modules (features/*) get wired in here as each one
// is actually implemented; the rest are still comment-only placeholders.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    JwtVerifyModule,
    BrandsModule,
    CreatorsModule,
    MeModule,
    UsersModule,
    UserConsumerModule,
    RegistrationsModule,
    ImporterModule,
    DailySalesModule,
    OfficialLiveModule,
    AffiliateLiveModule,
    ContentGraphicModule,
    KolPerformanceModule,
    KolProductShipmentsModule,
    PromotionCampaignsModule,
    MonthlyTargetsModule,
    TodayFocusModule,
    MonthlyReportModule,
    TopPerformersModule,
    DashboardOverviewModule,
    KalodataModule,
  ],
})
export class AppModule {}
