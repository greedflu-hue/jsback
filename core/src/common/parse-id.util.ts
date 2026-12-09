import { BadRequestException } from '@nestjs/common';

export function parseBigIntId(id: string, label: string): bigint {
  try {
    return BigInt(id);
  } catch {
    throw new BadRequestException(`Invalid ${label} id: ${id}`);
  }
}

export function parseIntId(id: string, label: string): number {
  const parsed = Number(id);
  if (!Number.isInteger(parsed)) {
    throw new BadRequestException(`Invalid ${label} id: ${id}`);
  }
  return parsed;
}
