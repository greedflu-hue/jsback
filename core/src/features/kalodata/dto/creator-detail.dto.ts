import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  Min,
  Matches,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

const REGIONS = [
  'US',
  'BR',
  'MX',
  'ID',
  'JP',
  'MY',
  'PH',
  'SG',
  'TH',
  'VN',
  'GB',
  'ES',
  'DE',
  'FR',
  'IT',
  'PL',
  'NL',
  'BE',
  'CZ',
  'AT',
  'GR',
  'PT',
  'HU',
  'IE',
];
const LANGUAGES = [
  'zh-CN',
  'en-US',
  'id-ID',
  'th-TH',
  'vi-VN',
  'es-ES',
  'ja-JP',
  'pt-BR',
  'ko-KR',
  'fr-FR',
  'de-DE',
  'pl-PL',
  'nl-NL',
  'cs-CZ',
  'el-GR',
  'hu-HU',
  'pt-PT',
  'it-IT',
];
const CURRENCIES = [
  'CNY',
  'USD',
  'IDR',
  'VND',
  'THB',
  'MYR',
  'JPY',
  'PHP',
  'GBP',
  'SGD',
  'MXN',
  'EUR',
  'BRL',
  'PLN',
  'CZK',
  'HUF',
];
const NAMED_RANGES = new Set([
  'lastDay',
  'last7Day',
  'last30Day',
  'last60Day',
  'last90Day',
  'last180Day',
  'last365Day',
]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const NUMERIC_ID = /^\d+$/;

function isCalendarDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

@ValidatorConstraint({ name: 'kalodataDateRange' })
class KalodataDateRange implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string') return false;
    if (NAMED_RANGES.has(value) || (value.length === 7 && MONTH.test(value))) {
      return true;
    }

    const [start, end, ...rest] = value.split('~');
    return (
      end !== undefined &&
      rest.length === 0 &&
      isCalendarDate(start) &&
      isCalendarDate(end) &&
      start <= end
    );
  }

  defaultMessage(): string {
    return 'date_range must be a supported named range, YYYY-MM, or an ordered YYYY-MM-DD~YYYY-MM-DD range';
  }
}

export class TrackCreatorDto {
  @Matches(NUMERIC_ID)
  creator_id!: string;

  @IsIn(REGIONS)
  region = 'TH';

  @IsIn(LANGUAGES)
  language = 'th-TH';

  @IsIn(CURRENCIES)
  currency = 'THB';

  @Validate(KalodataDateRange)
  date_range = 'last7Day';
}

export class UpdateCreatorPeriodDto {
  @Validate(KalodataDateRange)
  date_range!: string;
}

export class UpdateKalodataSettingsDto extends UpdateCreatorPeriodDto {
  @IsInt()
  @Min(0)
  revision!: number;
}

export class AddTrackedCreatorDto {
  @Matches(NUMERIC_ID)
  creator_id!: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(REGIONS)
  region?: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(LANGUAGES)
  language?: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(CURRENCIES)
  currency?: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @Validate(KalodataDateRange)
  date_range?: string;
}

export class CreatorDetailDto extends TrackCreatorDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @IsInt({ each: true })
  category_ids?: number[];

  @ValidateIf((_, value: unknown) => value !== undefined)
  @Matches(NUMERIC_ID)
  shop_id?: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  need_extra?: boolean;
}
