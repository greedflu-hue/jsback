// DB-backed brand detection (aliases come from Brand.aliases): filename
// first, sheet names as fallback, case-insensitive substring, reject on
// 0-or-multiple matches. Ported from the removed Python brand_detect.py
// with the same behavior.
export interface BrandAliasRow {
  code: string;
  aliases: string[];
}

function matches(text: string, markers: string[]): boolean {
  const lower = text.toLowerCase();
  return markers.some((marker) => lower.includes(marker.toLowerCase()));
}

function detectFromFilename(filename: string, brands: BrandAliasRow[]): string | null {
  const hits = brands.filter((b) => matches(filename, b.aliases));
  return hits.length === 1 ? hits[0].code : null;
}

function detectFromSheets(sheetNames: string[], brands: BrandAliasRow[]): string | null {
  const hits = new Set<string>();
  for (const name of sheetNames) {
    for (const b of brands) {
      if (matches(name, b.aliases)) hits.add(b.code);
    }
  }
  return hits.size === 1 ? [...hits][0] : null;
}

// Filename first, sheet names as fallback. Returns the brand code or
// null — callers must treat null as "ask a human", not "guess".
export function detectBrand(
  filename: string,
  sheetNames: string[],
  brands: BrandAliasRow[],
): string | null {
  const withAliases = brands.filter((b) => b.aliases.length > 0);
  return detectFromFilename(filename, withAliases) ?? detectFromSheets(sheetNames, withAliases);
}
