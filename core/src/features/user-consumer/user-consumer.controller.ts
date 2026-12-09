import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import type { ClassConstructor } from 'class-transformer';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  UserDeletedEventPayloadDto,
  UserEventPayloadDto,
} from './dto/user-event-payload.dto.js';
import { UserConsumerService } from './user-consumer.service.js';

const ROUTING_KEY_USER_CREATED = 'auth.user.created';
const ROUTING_KEY_USER_UPDATED = 'auth.user.updated';
const ROUTING_KEY_USER_DELETED = 'auth.user.deleted';

interface AmqpConsumeMessage {
  fields?: { routingKey?: string };
}

interface AmqpChannel {
  ack(message: AmqpConsumeMessage): void;
  nack(message: AmqpConsumeMessage, allUpTo?: boolean, requeue?: boolean): void;
}

// Ported from jsw-kol-backend/core's own UserconsumerController almost
// unchanged — same manual-dispatch-off-the-real-AMQP-routing-key pattern,
// same ack/nack shape. Only the payload DTOs and the service underneath
// differ (no kol_profile/role sync — see UserConsumerService).
@Controller()
export class UserConsumerController {
  private readonly logger = new Logger(UserConsumerController.name);

  constructor(private readonly userConsumerService: UserConsumerService) {}

  // Bound to `auth.user.*` (see main.ts). NestJS's pattern-based routing
  // relies on a `pattern` field set by Nest clients, which auth/ (a plain
  // AMQP publisher via Kombu, not a Nest microservice client) never
  // sends, so every message lands here regardless of routing key —
  // dispatch manually off the real AMQP routing key instead.
  @EventPattern()
  async handleUser(
    @Ctx() context: RmqContext,
    @Payload() data: unknown,
  ): Promise<void> {
    const message = context.getMessage() as AmqpConsumeMessage;
    const channel = context.getChannelRef() as AmqpChannel;
    const routingKey = message.fields?.routingKey;

    const raw = this.normalizePayload(data);
    if (!raw) {
      this.logger.error(
        `Dropping message for routing key ${routingKey}: unparseable payload`,
      );
      channel.nack(message, false, false);
      return;
    }

    try {
      switch (routingKey) {
        case ROUTING_KEY_USER_CREATED:
          await this.userConsumerService.handleUserCreated(
            this.validatePayload(UserEventPayloadDto, raw),
          );
          break;
        case ROUTING_KEY_USER_UPDATED:
          await this.userConsumerService.handleUserUpdated(
            this.validatePayload(UserEventPayloadDto, raw),
          );
          break;
        case ROUTING_KEY_USER_DELETED:
          await this.userConsumerService.handleUserDeleted(
            this.validatePayload(UserDeletedEventPayloadDto, raw),
          );
          break;
        default:
          this.logger.warn(`Unhandled routing key: ${routingKey}`);
      }
      channel.ack(message);
    } catch (error) {
      this.logger.error(
        `Failed to process routing key ${routingKey}`,
        error instanceof Error ? error.stack : error,
      );
      // No dead-letter exchange configured yet, so requeueing would spin
      // forever on a persistent failure with prefetch(1). Drop instead.
      channel.nack(message, false, false);
    }
  }

  private normalizePayload(data: unknown): unknown {
    if (typeof data !== 'string') {
      return data;
    }
    try {
      return JSON.parse(data);
    } catch {
      return null;
    }
  }

  private validatePayload<T extends object>(
    dtoClass: ClassConstructor<T>,
    raw: unknown,
  ): T {
    const payload = plainToInstance(dtoClass, raw, {
      excludeExtraneousValues: true,
    });
    const errors = validateSync(payload);
    if (errors.length > 0) {
      throw new Error(
        `Invalid payload for ${dtoClass.name}: ${errors.toString()}`,
      );
    }
    return payload;
  }
}
