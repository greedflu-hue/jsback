// TS port of the removed importer/lib/xlsx_reader.py — that version hand-rolled
// zip+XML parsing because the environment had no openpyxl available;
// here we just use `xlsx` (SheetJS) directly. `cellDates: false` keeps
// date-formatted cells as their raw numeric serial (matches Python's
// behavior exactly — dates there were never auto-converted either, see
// excelSerialToDate below), so every caller's existing
// serial-number-to-date math ports over unchanged.
import * as XLSX from 'xlsx';

export type SheetRow = Record<string, string>;

export function listSheets(path: string): string[] {
  const wb = XLSX.readFile(path, { bookSheets: true });
  return wb.SheetNames;
}

// Returns one {col_letter: value} dict per row (0-indexed), same shape
// as the Python reader — every existing column-letter-keyed helper
// (resolve_columns, forward_fill_column, _col_to_num, ...) ports as-is
// against this.
export function readSheet(
  path: string,
  sheetName: string,
  maxRows?: number,
  // Columns whose time-only cells (h:mm / h:mm:ss) come back as the text
  // Excel shows ("1:42") instead of a day-fraction — see rawCellText.
  timeTextCols?: ReadonlySet<string>,
): SheetRow[] {
  // sheetStubs: true keeps a cell that exists in the XML but carries no
  // <v> at all (SheetJS would otherwise drop it from `ws` entirely) —
  // Python's reader still records it as `cells[col] = ""` (any <c>
  // element gets an entry, value-less or not), and without this a row
  // made up only of such cells would wrongly look identical to a row
  // with no <row> tag at all (see the empty-row skip below).
  const wb = XLSX.readFile(path, {
    sheets: [sheetName],
    cellDates: false,
    cellNF: true, // number formats, so a time-only cell can be told apart
    sheetStubs: true,
  });
  const ws = wb.Sheets[sheetName];
  if (!ws || !ws['!ref']) return [];

  const range = XLSX.utils.decode_range(ws['!ref']);
  // A cell merged down several rows (e.g. one date over 3 campaign rows)
  // only holds its value in the top row; copy it into the rest so every
  // row is self-contained. Vertical-only merges: horizontal/block merges
  // are header banners the parsers already carry across themselves.
  for (const m of ws['!merges'] ?? []) {
    if (m.s.c !== m.e.c || m.s.r === m.e.r) continue;
    const top = ws[XLSX.utils.encode_cell(m.s)] as XLSX.CellObject | undefined;
    if (top === undefined) continue;
    for (let r = m.s.r + 1; r <= m.e.r; r++) {
      ws[XLSX.utils.encode_cell({ r, c: m.s.c })] = top;
    }
  }
  const rows: SheetRow[] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    if (maxRows !== undefined && rows.length >= maxRows) break;
    const row: SheetRow = {};
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as
        XLSX.CellObject | undefined;
      if (cell === undefined) continue;
      const colLetter = XLSX.utils.encode_col(c);
      row[colLetter] = rawCellText(cell, timeTextCols?.has(colLetter));
    }
    // Python's reader iterates actual <row> XML elements — a row number
    // with no <row> tag at all (common for a fully blank row; Excel
    // typically omits the tag rather than writing an empty one) never
    // becomes a list entry there. A row with at least one <c> (even a
    // value-less one, now kept above via sheetStubs) always produces at
    // least one key, so this only ever catches a genuine full-row gap —
    // confirmed via a real file where, before sheetStubs was added, this
    // shifted every row index below a gap by the gap's size.
    if (Object.keys(row).length === 0) continue;
    rows.push(row);
  }
  return rows;
}

// Matches Python's raw-<v>-text behavior exactly, not SheetJS's typed
// `.v` — confirmed by inspecting the real XML: an error cell's <v> IS
// the display text ("#DIV/0!"), but SheetJS's `.v` holds its internal
// numeric error code instead (.w has the display text); a boolean
// cell's <v> is literally "0"/"1", but SheetJS's `.v` is a JS boolean,
// which stringifies to "false"/"true" instead.
function rawCellText(cell: XLSX.CellObject, timeAsText = false): string {
  if (cell.t === 'z') return ''; // stub: a <c> with no <v> at all
  // A time-only cell (h:mm / h:mm:ss), when the caller asks for it, is read as the text Excel shows
  // ("1:42", "0:00:29"), not as its day-fraction (0.0708...) — a typed
  // "1:42" meaning 1 min 42 s is stored as 1 h 42 min, and only the shown
  // text keeps what the person typed.
  if (
    timeAsText &&
    cell.t === 'n' &&
    typeof cell.v === 'number' &&
    cell.v >= 0 &&
    cell.v < 1 &&
    cell.w &&
    /^\[?h{1,2}\]?:mm(:ss)?(;@)?$/i.test(cell.z?.toString() ?? '')
  ) {
    return cell.w;
  }
  if (cell.t === 'e') return cell.w ?? String(cell.v);
  if (cell.t === 'b') return cell.v ? '1' : '0';
  if (cell.v === undefined || cell.v === null) return '';
  return String(cell.v);
}

const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

export function excelSerialToDate(serial: string): Date {
  // Number('') is 0, not NaN — guard explicitly so a blank/stub cell
  // falls through to the DD/M/YYYY attempt (and then throws, matching
  // Python's float('') raising ValueError) instead of resolving to the
  // Excel epoch itself.
  const n = serial.trim() === '' ? NaN : Number(serial);
  if (!Number.isNaN(n)) {
    return new Date(EXCEL_EPOCH_MS + Math.trunc(n) * 86_400_000);
  }
  // Not a numeric serial — BOH's Official Live Report switches from real date serials to
  // hand-typed "DD/M/YYYY" text partway through. Recover that instead of
  // throwing.
  // RDL's affiliate sheets type the date as "04.10.26" (DD.MM.YY) and Dinto's
  // official live as "13-08-2026 20:00" — same idea, so DD.MM.YY(YY),
  // DD/MM/YY(YY) and DD-MM-YYYY (with an optional time, ignored) are read the
  // same way.
  const m =
    /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(
      serial.trim(),
    );
  if (!m) throw new Error(`Not a date serial or DD/M/YYYY text: ${serial}`);
  const [, d, mo, y] = m;
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const date = new Date(Date.UTC(year, Number(mo) - 1, Number(d)));
  // 31/02 would roll over into March — not a date, so don't invent one.
  if (date.getUTCMonth() !== Number(mo) - 1) {
    throw new Error(`Not a real date: ${serial}`);
  }
  return date;
}

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function normalizeLabel(s: string | undefined): string {
  return (s ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ');
}

export function cleanNumber(v: string | undefined): number | null {
  if (v === undefined) return null;
  // "฿2,838" — a baht sign and thousands commas typed into the cell (Dinto's
  // official live revenue); both are formatting, not part of the number.
  const s = v
    .trim()
    .replace(/^฿\s*/, '')
    .replace(/^(\d{1,3})((,\d{3})+)(?=\.|$)/, (m) => m.replace(/,/g, ''));
  if (s === '' || s === '-') return null;
  // "340.598.01" — a thousands separator typed as "." (RDL's paid affiliate
  // sheet). Two or more dots can't be a plain number, so read the last as
  // the decimal point and drop the rest.
  const n = Number(
    /^\d{1,3}(\.\d{3})+\.\d{1,2}$/.test(s) ? s.replace(/\.(?=.*\.)/g, '') : s,
  );
  return Number.isNaN(n) ? null : n;
}

export function forwardFillColumn(
  rows: SheetRow[],
  col: string,
  start: number,
): (string | null)[] {
  let current: string | null = null;
  const filled: (string | null)[] = [];
  for (const r of rows.slice(start)) {
    const val = r[col];
    if (val) current = val;
    filled.push(current);
  }
  return filled;
}

export function colToNum(col: string): number {
  let n = 0;
  for (const c of col) n = n * 26 + (c.charCodeAt(0) - 64);
  return n;
}
