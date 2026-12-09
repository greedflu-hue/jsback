// Lets the importer accept a CSV export of one sheet: converts it to a
// one-sheet .xlsx buffer shaped like the real workbook, so every parser
// downstream stays untouched. Excel writes a CSV as *displayed* text
// (" 4,064 ", "2.35%", "1-Aug"), while a real xlsx cell holds the raw
// number / date serial the parsers expect — so numeric, percent and date
// text are turned back into those here. Anything else stays text.
import * as XLSX from 'xlsx';

// Same assumption as kol-performance-parser's DEFAULT_YEAR: "1-Aug" and
// "20/08" carry no year, and every brand's real file covers 2026.
// ponytail: hardcoded year, take it from the upload form if files for another year appear.
const DEFAULT_YEAR = 2026;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

function serial(year: number, month: number, day: number): number | null {
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  // Date.UTC rolls 31/02 into March — reject rather than invent a date.
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return (ms - EXCEL_EPOCH_MS) / 86_400_000;
}

export function csvCellValue(raw: string): string | number {
  const s = raw.trim();

  // Leading-zero ("0987...") and very long digit strings are phone numbers /
  // IDs, not quantities — a number would drop the zero or lose precision.
  // Digits only: "01/08/26" starts with 0 too, and is a date.
  if (/^\d{16,}$/.test(s) || /^0\d[\d.,]*$/.test(s)) return raw;

  if (/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(s)) {
    return Number(s.replace(/,/g, ''));
  }
  if (/^-?\d+(\.\d+)?%$/.test(s)) return Number(s.slice(0, -1)) / 100;

  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(s); // DD/MM/YY(YY)
  if (m) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return serial(year, Number(m[2]), Number(m[1])) ?? raw;
  }
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(s); // DD/MM
  if (m) return serial(DEFAULT_YEAR, Number(m[2]), Number(m[1])) ?? raw;
  m = /^(\d{1,2})[- ]([A-Za-z]{3})$/.exec(s); // D-Mon
  if (m) {
    const month = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    return month ? (serial(DEFAULT_YEAR, month, Number(m[1])) ?? raw) : raw;
  }
  return raw;
}

// "[RDL] Daily & Monthly Sales Report(Official Live Report).csv" ->
// "Official Live Report": the export names the file after its sheet in the
// last (balanced) parentheses, which is what Brand.sheetMap refers to.
export function sheetNameFromFilename(filename: string): string {
  const base = filename.replace(/\.csv$/i, '').trim();
  if (base.endsWith(')')) {
    let depth = 0;
    for (let i = base.length - 1; i >= 0; i--) {
      if (base[i] === ')') depth++;
      else if (base[i] === '(' && --depth === 0) {
        const name = base.slice(i + 1, -1).trim();
        // Excel caps sheet names at 31 chars.
        return name ? name.slice(0, 31) : 'Sheet1';
      }
    }
  }
  return 'Sheet1';
}

export function csvToXlsx(csv: Buffer, filename: string): Buffer {
  // Excel pads a CSV with up to a million comma-only rows; dropping them
  // up front is ~100x faster than letting SheetJS parse them (parsers skip
  // blank rows anyway, so nothing downstream shifts).
  const text = csv.toString('utf8').replace(/^,*\r?\n/gm, '');
  // raw: keep every cell as the CSV's own text — SheetJS's own type
  // guessing would eat "0987..." phone numbers and re-read dates as m/d.
  const src = XLSX.read(text, { type: 'string', raw: true });
  const ws = src.Sheets[src.SheetNames[0]];

  // KOL files type PERIOD POST as "10.1" / "15.9" (day.month), which would
  // otherwise read as the plain number 10.1 -> a date in 1900.
  const periodPostCols = new Set<number>();
  for (const addr of Object.keys(ws)) {
    if (addr.startsWith('!')) continue;
    if (
      String((ws[addr] as XLSX.CellObject).v)
        .trim()
        .toLowerCase() === 'period post'
    ) {
      periodPostCols.add(XLSX.utils.decode_cell(addr).c);
    }
  }

  const out: XLSX.WorkSheet = {};
  let maxR = 0;
  let maxC = 0;
  // Walk the cells that exist, not ws['!ref']: Excel pads a CSV with up to
  // a million empty rows, which would make the range scan below crawl.
  for (const addr of Object.keys(ws)) {
    if (addr.startsWith('!')) continue;
    const cell = ws[addr] as XLSX.CellObject;
    const text = String(cell.v ?? '');
    if (text.trim() === '') continue;
    const { r, c } = XLSX.utils.decode_cell(addr);
    const dm =
      periodPostCols.has(c) && /^(\d{1,2})\.(\d{1,2})$/.exec(text.trim());
    const v = dm
      ? (serial(DEFAULT_YEAR, Number(dm[2]), Number(dm[1])) ?? text)
      : csvCellValue(text);
    out[addr] = typeof v === 'number' ? { t: 'n', v } : { t: 's', v };
    maxR = Math.max(maxR, r);
    maxC = Math.max(maxC, c);
  }
  out['!ref'] = XLSX.utils.encode_range({ r: 0, c: 0 }, { r: maxR, c: maxC });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, out, sheetNameFromFilename(filename));
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
