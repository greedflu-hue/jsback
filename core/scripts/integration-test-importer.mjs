import { NestFactory } from '@nestjs/core';
import { readFile } from 'node:fs/promises';
import { AppModule } from '../dist/app.module.js';
import { ImporterService } from '../dist/features/importer/importer.service.js';

const file = process.argv[2];
const filename = file.split('/').pop();

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
const importer = app.get(ImporterService);

const buffer = await readFile(file);
const [result] = await importer.previewUploadedFiles([
  { originalname: filename, buffer },
]);

console.log(JSON.stringify({
  filename: result.filename,
  brand: result.brand,
  error: result.error,
  brandNotDetected: result.brandNotDetected,
  unresolvedSheetMapKeys: result.unresolvedSheetMapKeys,
  unknownSheets: result.unknownSheets,
  resultsSummary: Object.fromEntries(
    Object.entries(result.results).map(([k, v]) => [k, {
      created: v.created, updated: v.updated, unchanged: v.unchanged,
      scope: v.scope, deletionCandidates: v.deletionCandidates?.length,
    }]),
  ),
  sampleCounts: Object.fromEntries(
    Object.entries(result.samples).map(([k, v]) => [k, v.length]),
  ),
  warningCounts: Object.fromEntries(
    Object.entries(result.warnings).map(([k, v]) => [
      k,
      Array.isArray(v) ? v.length : Object.fromEntries(Object.entries(v).map(([k2, v2]) => [k2, v2.length])),
    ]),
  ),
}, null, 2));

await app.close();
