// A row the importer dropped, or imported without being able to read one of
// its fields. The upload screen lists these under "Row issues" (source_row
// shows as "Row N", brand/source_file are hidden) so a row that quietly
// vanished — or lost its date — is visible before commit.
export interface RowIssueWarning {
  brand: string;
  reason: string;
  value: string;
  source_file: string;
  source_row: number;
}

// "20/08", "1-Aug", "5.9.26": text that is plainly a date typed into a cell
// Excel kept as text.
export const DATE_LIKE_TEXT =
  /^\d{1,2}[./-]\d{1,2}([./-]\d{2,4})?(\s.*)?$|^\d{1,2}[ -][A-Za-z]{3,}/;
