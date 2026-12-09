import {
  BadRequestException,
  Body,
  Controller,
  FileTypeValidator,
  FileValidator,
  MaxFileSizeValidator,
  ParseFilePipe,
  Post,
  Req,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../../common/auth/jwt-verify.guard.js';
import { CurrentUserService } from '../../common/auth/current-user.service.js';
import type {
  FileImportResult,
  FileDecisions,
  FileSheetOverrides,
  FileBrandOverride,
} from './importer.service.js';
import { ImporterService, TABLE_KEYS } from './importer.service.js';

const XLSX_MIME_TYPE =
  /^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet$/;

// A CSV is plain text — it has no magic number, so FileTypeValidator can't
// vouch for it. Accept by extension; a non-CSV still has to be a real xlsx.
class XlsxOrCsvValidator extends FileValidator<Record<string, never>> {
  private readonly xlsx = new FileTypeValidator({ fileType: XLSX_MIME_TYPE });
  constructor() {
    super({});
  }
  isValid(file?: Express.Multer.File): boolean | Promise<boolean> {
    if (file && /\.csv$/i.test(file.originalname)) return true;
    return this.xlsx.isValid(file);
  }
  buildErrorMessage(file: Express.Multer.File): string {
    return this.xlsx.buildErrorMessage(file).replace('xlsx', '.xlsx or .csv');
  }
}

const FILE_VALIDATORS = [
  new XlsxOrCsvValidator(),
  new MaxFileSizeValidator({ maxSize: 25 * 1024 * 1024 }),
];

// Built from TABLE_KEYS (not hand-listed) so this can't drift from what
// ImporterService actually produces keys for.
const ConfirmedFullSchema = z
  .object(
    Object.fromEntries(TABLE_KEYS.map((k) => [k, z.boolean().optional()])),
  )
  .strict();
const FileDecisionsSchema = z
  .object({
    filename: z.string(),
    confirmedFull: ConfirmedFullSchema.default({}),
  })
  .strict();
const DecisionsSchema = z.array(FileDecisionsSchema);

// One-off, per-request sheet-name resolutions for a file whose brand has
// an unresolvedSheetMapKey from a prior preview — see importer.service.ts's
// sheetOverrides doc comment. Value is a real sheet name from that file's
// own sheetNames list, or the literal "not_used".
const SheetOverridesFileSchema = z
  .object({
    filename: z.string(),
    sheetOverrides: z.record(z.string(), z.string()),
  })
  .strict();
const SheetOverridesSchema = z.array(SheetOverridesFileSchema);

// One-off, per-request manual brand pick for a file whose brand couldn't
// be auto-detected at all (see importer.service.ts's brandNotDetected /
// brandOverride doc comments) — checked against real Brand rows inside
// ImporterService, not here (this is just shape validation).
const BrandOverridesFileSchema = z
  .object({
    filename: z.string(),
    brand: z.string(),
  })
  .strict();
const BrandOverridesSchema = z.array(BrandOverridesFileSchema);

@Controller('import')
export class ImporterController {
  constructor(
    private readonly importer: ImporterService,
    private readonly currentUser: CurrentUserService,
  ) {}

  // Phase 1 of the daily upload flow: staff picks however many brand
  // files changed today and drops them all in at once — brand is auto-
  // detected per file (see brand-detect.util.ts), not chosen in
  // this form. Parses and matches for real (so counts/deletion
  // candidates are accurate) but writes nothing — see ImporterService's
  // reconcile() for why preview and commit share the exact same matching
  // path.
  @Post('preview')
  @UseInterceptors(
    FilesInterceptor('files', 10, { limits: { fileSize: 25 * 1024 * 1024 } }),
  )
  async preview(
    @UploadedFiles(
      new ParseFilePipe({ fileIsRequired: true, validators: FILE_VALIDATORS }),
    )
    files: Express.Multer.File[],
    @Body('sheetOverrides') sheetOverridesRaw: string | undefined,
    @Body('brandOverrides') brandOverridesRaw: string | undefined,
  ): Promise<{ results: FileImportResult[] }> {
    const sheetOverrides = this.parseSheetOverrides(sheetOverridesRaw, files);
    const brandOverrides = this.parseBrandOverrides(brandOverridesRaw, files);
    const results = await this.importer.previewUploadedFiles(
      files.map((f) => ({ originalname: f.originalname, buffer: f.buffer })),
      sheetOverrides,
      brandOverrides,
    );
    return { results };
  }

  // Phase 2: the browser re-submits the SAME files it sent to /preview
  // (no server-side session — see importer.service.ts) plus `decisions`,
  // the staff's per-file "is this table's upload complete for the
  // detected range" confirmations. Writes for real; a table only gets
  // soft-deleted where its confirmedFull is explicitly true.
  @Post('commit')
  @UseInterceptors(
    FilesInterceptor('files', 10, { limits: { fileSize: 25 * 1024 * 1024 } }),
  )
  async commit(
    @UploadedFiles(
      new ParseFilePipe({ fileIsRequired: true, validators: FILE_VALIDATORS }),
    )
    files: Express.Multer.File[],
    @Body('decisions') decisionsRaw: string | undefined,
    @Body('sheetOverrides') sheetOverridesRaw: string | undefined,
    @Body('brandOverrides') brandOverridesRaw: string | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ results: FileImportResult[] }> {
    const decisions = this.parseDecisions(decisionsRaw, files);
    const sheetOverrides = this.parseSheetOverrides(sheetOverridesRaw, files);
    const brandOverrides = this.parseBrandOverrides(brandOverridesRaw, files);
    const userId = await this.currentUser.resolveId(request);
    const results = await this.importer.commitUploadedFiles(
      files.map((f) => ({ originalname: f.originalname, buffer: f.buffer })),
      decisions,
      userId,
      sheetOverrides,
      brandOverrides,
    );
    return { results };
  }

  // Desync guard: with no server-side session tying a commit back to the
  // preview that produced it, `decisions` must line up with `files`
  // exactly by filename and order, or a stale/mismatched confirmation
  // (e.g. from a previous preview) could silently apply to the wrong
  // file's table.
  private parseDecisions(
    raw: string | undefined,
    files: Express.Multer.File[],
  ): FileDecisions[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw ?? '[]');
    } catch {
      throw new BadRequestException('decisions must be valid JSON');
    }
    const result = DecisionsSchema.safeParse(parsed);
    if (!result.success) {
      throw new BadRequestException(
        `decisions is malformed: ${result.error.message}`,
      );
    }
    const decisions = result.data;
    const mismatched =
      decisions.length !== files.length ||
      decisions.some((d, i) => d.filename !== files[i].originalname);
    if (mismatched) {
      throw new BadRequestException(
        'decisions must match files exactly by filename and order',
      );
    }
    return decisions;
  }

  // Same desync guard as parseDecisions, but for sheetOverrides — unlike
  // decisions (always present per file), a file with everything already
  // resolved has no overrides to send, so this list may be a strict
  // subset of `files` rather than lining up 1:1 by index; only checks
  // that every entry that IS present names a real uploaded file.
  private parseSheetOverrides(
    raw: string | undefined,
    files: Express.Multer.File[],
  ): FileSheetOverrides[] {
    if (!raw) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BadRequestException('sheetOverrides must be valid JSON');
    }
    const result = SheetOverridesSchema.safeParse(parsed);
    if (!result.success) {
      throw new BadRequestException(
        `sheetOverrides is malformed: ${result.error.message}`,
      );
    }
    const filenames = new Set(files.map((f) => f.originalname));
    const unknown = result.data.find((o) => !filenames.has(o.filename));
    if (unknown) {
      throw new BadRequestException(
        `sheetOverrides references a file not in this upload: ${unknown.filename}`,
      );
    }
    return result.data;
  }

  // Same shape/desync validation as parseSheetOverrides — a subset of
  // `files`, since only a file whose brand couldn't be auto-detected
  // needs one.
  private parseBrandOverrides(
    raw: string | undefined,
    files: Express.Multer.File[],
  ): FileBrandOverride[] {
    if (!raw) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BadRequestException('brandOverrides must be valid JSON');
    }
    const result = BrandOverridesSchema.safeParse(parsed);
    if (!result.success) {
      throw new BadRequestException(
        `brandOverrides is malformed: ${result.error.message}`,
      );
    }
    const filenames = new Set(files.map((f) => f.originalname));
    const unknown = result.data.find((o) => !filenames.has(o.filename));
    if (unknown) {
      throw new BadRequestException(
        `brandOverrides references a file not in this upload: ${unknown.filename}`,
      );
    }
    return result.data;
  }
}
