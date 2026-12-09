import { IsBoolean, IsIn, IsOptional } from 'class-validator';

// Mirrors PlatformCode (brands.schema.prisma) — kept as a local literal
// list rather than importing the Prisma enum so class-validator's @IsIn
// has plain strings to check against.
export const PLATFORM_CODES = [
  'shopee',
  'lazada',
  'tiktok',
  'offline',
  'meta',
  'unknown',
] as const;

export class BrandPlatformDto {
  @IsIn(PLATFORM_CODES)
  platform!: (typeof PLATFORM_CODES)[number];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
