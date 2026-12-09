import { setTimeout as delay } from 'node:timers/promises';
import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../../generated/prisma/client.js';
import type { CreatorDetailDto } from './dto/creator-detail.dto.js';

const CREATOR_DETAIL_URL =
  'https://www.kalodata.com/openapi/v1/tiktok/creator/detail';
const REQUEST_LIMIT = 500;
const WINDOW_MS = 10_000;
const TIMEOUT_MS = 10_000;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class KalodataCreditException extends ServiceUnavailableException {
  constructor() {
    super({
      message: 'Kalodata API credits are insufficient',
      code: 'KALODATA_INSUFFICIENT_CREDIT',
    });
  }
}

function checkCredit(result: unknown): void {
  if (
    isObject(result) &&
    result.success === false &&
    String(result.code) === '2016'
  ) {
    throw new KalodataCreditException();
  }
}

@Injectable()
export class KalodataService {
  private readonly requestStarts: number[] = [];
  constructor(private readonly config: ConfigService) {}

  async getCreatorDetail(
    request: CreatorDetailDto,
    backgroundSignal?: AbortSignal,
  ): Promise<Prisma.InputJsonObject> {
    const apiKey = this.config.get<string>('KALODATA_API_KEY')?.trim();
    if (!apiKey) {
      throw new ServiceUnavailableException('Kalodata is not configured');
    }

    backgroundSignal?.throwIfAborted();
    let waitMs = this.reserveRequest();
    while (waitMs > 0 && backgroundSignal) {
      await delay(waitMs, undefined, { signal: backgroundSignal });
      waitMs = this.reserveRequest();
    }
    if (waitMs > 0) this.failRateLimit();
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const signal = backgroundSignal
      ? AbortSignal.any([timeout, backgroundSignal])
      : timeout;
    const response = await fetch(CREATOR_DETAIL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'secret-key': apiKey },
      body: JSON.stringify(request),
      redirect: 'error',
      signal,
    }).catch(() => this.failRequest(timeout));

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 429) this.failRateLimit();
      throw new BadGatewayException(
        'Kalodata returned an unsuccessful response',
      );
    }

    const result: unknown = await response
      .json()
      .catch(() => this.failRequest(timeout));
    checkCredit(result);
    if (
      !isObject(result) ||
      result.success !== true ||
      !isObject(result.data)
    ) {
      throw new BadGatewayException(
        'Kalodata returned an unsuccessful or invalid response',
      );
    }

    // The object came from response.json(), so its values are JSON-compatible.
    return result.data as Prisma.InputJsonObject;
  }

  private reserveRequest(): number {
    const now = performance.now();
    while (
      this.requestStarts.length > 0 &&
      this.requestStarts[0] <= now - WINDOW_MS
    ) {
      this.requestStarts.shift();
    }
    if (this.requestStarts.length >= REQUEST_LIMIT) {
      return Math.ceil(this.requestStarts[0] + WINDOW_MS - now);
    }
    this.requestStarts.push(now);
    return 0;
  }

  private failRateLimit(): never {
    throw new HttpException(
      'Kalodata rate limit reached',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private failRequest(signal: AbortSignal): never {
    if (signal.aborted) {
      throw new GatewayTimeoutException('Kalodata request timed out');
    }
    throw new BadGatewayException('Could not read the Kalodata response');
  }
}
