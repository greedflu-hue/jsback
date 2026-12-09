import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { BrandPlatformDto } from './brand-platform.dto.js';

export class CreateBrandDto {
  // No format constraint beyond non-empty — real codes are short brand
  // abbreviations (RDL, BOH, ...) but that's convention, not a rule
  // worth enforcing. Immutable after creation — see UpdateBrandDto's
  // comment for why (several importer parsers still key hardcoded
  // per-brand logic off this literal string).
  @IsString()
  @IsNotEmpty()
  code!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsDateString()
  launchDate?: string;

  // Substrings matched (case-insensitive) against an uploaded import
  // file's name/sheet names to identify this brand — see
  // brands.schema.prisma's field comment and importer.service.ts's
  // detectBrand(). Not required at creation; the importer's manual
  // brand picker (brandOverride) still works with none set, and aliases
  // can be added later via update.
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  aliases?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BrandPlatformDto)
  platforms?: BrandPlatformDto[];
}
