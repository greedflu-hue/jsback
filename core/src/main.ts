import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { MicroserviceOptions } from '@nestjs/microservices';
import { Transport } from '@nestjs/microservices';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor.js';

// Entry point for the business API service — 17-table CRUD + worker.
// Every request must carry a Bearer JWT (see common/auth/jwt-verify.guard.ts).
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // jsw-dashboard-frontend calls this service directly from the browser —
  // without this, the browser's preflight OPTIONS request 404s before the
  // real request ever goes out.
  app.enableCors({
    origin: (process.env.CORS_ALLOWED_ORIGINS ?? 'http://localhost:5175').split(
      ',',
    ),
    credentials: true,
  });
  // whitelist: strip fields not declared on the DTO; forbidNonWhitelisted:
  // reject the request instead of silently dropping them.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());

  // Consumes auth/'s transactional-outbox events (see UserConsumerModule)
  // — same exchange/routing-key shape as jsw-kol-backend/core's own
  // UserconsumerController, repointed at this repo's auth/ instead
  // ('dashboard.events', not 'kol.events'; own queue name so the two
  // never collide even sharing a broker).
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.RMQ,
    options: {
      urls: [process.env.RABBITMQ_URL ?? 'amqp://localhost:5672'],
      queue: 'dashboard',
      queueOptions: { durable: true },
      exchange: 'dashboard.events',
      exchangeType: 'topic',
      routingKey: 'auth.user.*',
      noAck: false,
      prefetchCount: 1,
    },
  });
  await app.startAllMicroservices();

  const port = process.env.PORT ?? 4000;
  await app.listen(port);
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start', error);
  process.exitCode = 1;
});
