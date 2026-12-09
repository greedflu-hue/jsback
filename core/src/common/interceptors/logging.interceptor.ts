import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const { method, url } = request;
    const start = Date.now();

    return next.handle().pipe(
      tap({
        next: () => this.log(method, url, response.statusCode, start),
        // The exception filter runs *outside* this interceptor, so
        // response.statusCode isn't set yet when this fires — derive the
        // status from the error itself instead.
        error: (err: unknown) => {
          const status =
            err instanceof HttpException ? err.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
          this.log(method, url, status, start);
        },
      }),
    );
  }

  private log(method: string, url: string, statusCode: number, start: number): void {
    const durationMs = Date.now() - start;
    this.logger.log(`${method} ${url} ${statusCode} ${durationMs}ms`);
  }
}
