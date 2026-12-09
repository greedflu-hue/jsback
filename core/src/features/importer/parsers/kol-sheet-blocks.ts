// Shared block-walking
// utilities for the KOL sheet's repeating-month-block layout (columns
// A-Y for August, AA-AY for September, ...), used by both the creators
// parser (identity) and the kol-performance parser (performance numbers,
// which genuinely differ month to month so it has always had to walk
// every block, not just the first).
import { colToNum, normalizeLabel, type SheetRow } from './xlsx-reader.js';

export function findHeaderRow(
  rows: SheetRow[],
  mustContain = 'ACCOUNT',
): number | null {
  const needle = mustContain.toLowerCase();
  for (let i = 0; i < rows.length; i++) {
    for (const v of Object.values(rows[i])) {
      if (v && v.toLowerCase().includes(needle)) return i;
    }
  }
  return null;
}

function numToCol(n: number): string {
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    n = Math.floor((n - 1) / 26);
    s = String.fromCharCode(65 + r) + s;
  }
  return s;
}

export function nextCol(col: string): string {
  return numToCol(colToNum(col) + 1);
}

// Real month-blocks run ~25-30 cols wide everywhere checked — a narrower
// "block" is a stray fragment at the sheet's ragged right edge, not a
// real repeating group.
const MIN_BLOCK_WIDTH = 15;

// Split the header row into repeating [start_col, end_col] blocks — a new
// block starts every time a label we've already seen in the CURRENT
// block reappears. Blocks narrower than MIN_BLOCK_WIDTH are dropped as
// noise.
export function findMonthBlocks(headerRow: SheetRow): [string, string][] {
  const cols = Object.keys(headerRow).sort((a, b) => colToNum(a) - colToNum(b));
  const blocks: [string, string][] = [];
  let seen = new Set<string>();
  let start: string | null = null;
  let prevCol: string | null = null;
  for (const c of cols) {
    const val = headerRow[c];
    if (!val) continue;
    if (seen.has(val)) {
      blocks.push([start!, prevCol!]);
      seen = new Set();
      start = null;
    }
    if (start === null) start = c;
    seen.add(val);
    prevCol = c;
  }
  if (start !== null) blocks.push([start, prevCol!]);
  return blocks.filter(
    ([s, e]) => colToNum(e) - colToNum(s) + 1 >= MIN_BLOCK_WIDTH,
  );
}

export const MONTH_ABBR: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

// The month name sits in row 0 at the spacer column right after the
// block's last column (verified: RDL has 'AUG' at Z, right after
// block-1's last column Y). Returns just the 1-12 month number — the
// year is resolved separately across the whole block sequence, since a
// brand's blocks can run past December into the next year.
export function monthNumberForBlock(
  row0: SheetRow,
  blockEndCol: string,
): number | null {
  const cols = Object.keys(row0).sort((a, b) => colToNum(a) - colToNum(b));
  const endIdx = cols.indexOf(blockEndCol);
  for (const c of cols.slice(endIdx + 1, endIdx + 3)) {
    const val = normalizeLabel(row0[c]);
    const abbr = val.slice(0, 3);
    if (val && abbr in MONTH_ABBR) return MONTH_ABBR[abbr];
  }
  return null;
}

// Turn a sequence of possibly-null month numbers into dates, rolling the
// year forward every time a month number is lower than the last real one
// seen (a brand's blocks running Sep -> Dec -> Jan means that Jan is next
// year, not defaultYear again).
export function assignPeriodMonths(
  monthNumbers: (number | null)[],
  defaultYear: number,
): (Date | null)[] {
  let year = defaultYear;
  let lastMonth: number | null = null;
  const out: (Date | null)[] = [];
  for (const m of monthNumbers) {
    if (m === null) {
      out.push(null);
      continue;
    }
    if (lastMonth !== null && m < lastMonth) year += 1;
    out.push(new Date(Date.UTC(year, m - 1, 1)));
    lastMonth = m;
  }
  return out;
}

// {field: col} for a one-off "Results" mini-table that sits AFTER a
// block's own end_col rather than inside any repeating block (confirmed
// on Laka's KOL sheet). Row-aligned with the block whose end_col is
// passed in — callers must pass that block's own row range. Only the
// FIRST match for each field is kept, so a second "...30 days" repeat of
// the same labels further right is ignored rather than silently
// overwriting the first.
export function findTrailingResultsColumns(
  headerRow: SheetRow,
  afterCol: string,
  fieldLabels: Record<string, string[]>,
): Record<string, string> {
  const cols = Object.keys(headerRow)
    .filter((c) => colToNum(c) > colToNum(afterCol))
    .sort((a, b) => colToNum(a) - colToNum(b));
  const resolved: Record<string, string> = {};
  for (const c of cols) {
    const label = normalizeLabel(headerRow[c]);
    if (!label) continue;
    for (const [field, candidates] of Object.entries(fieldLabels)) {
      if (field in resolved) continue;
      if (candidates.includes(label)) resolved[field] = c;
    }
  }
  return resolved;
}

// {field: col} for one block's column range, resolved by matching header
// text against `fieldLabels` (a {field: [candidate label, ...]} record —
// each caller passes its own, since the creators parser only needs
// account/platform/followers/pic while the kol-performance parser needs
// the full performance-field set).
export function resolveBlockColumns(
  headerRow: SheetRow,
  startCol: string,
  endCol: string,
  fieldLabels: Record<string, string[]>,
): { resolved: Record<string, string>; cols: string[] } {
  const cols = Object.keys(headerRow)
    .sort((a, b) => colToNum(a) - colToNum(b))
    .filter(
      (c) =>
        colToNum(startCol) <= colToNum(c) && colToNum(c) <= colToNum(endCol),
    );
  const byLabel = new Map<string, string>();
  for (const c of cols) {
    const v = headerRow[c];
    if (v) {
      const label = normalizeLabel(v);
      if (!byLabel.has(label)) byLabel.set(label, c);
    }
  }
  const resolved: Record<string, string> = {};
  for (const [field, candidates] of Object.entries(fieldLabels)) {
    for (const cand of candidates) {
      if (byLabel.has(cand)) {
        resolved[field] = byLabel.get(cand)!;
        break;
      }
    }
  }
  return { resolved, cols };
}
