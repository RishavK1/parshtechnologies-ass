import { parse as parseCsv } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { ApiError, requireValue } from "../shared/errors.ts";

export type CsvRow = { row: number; line: number; data: Record<string, string> };
export function readCsv(text: string, allowedHeaders: string[], requiredHeaders: string[]): CsvRow[] {
  requireValue(Buffer.byteLength(text, "utf8") <= 131072 && !text.includes("\0") && !text.includes("\ufffd"),
    422, "CSV_ENCODING_SIZE", "Use valid UTF-8 CSV up to 128 KiB without null bytes.");
  let records: { record: string[]; info: { lines: number } }[];
  try {
    records = parseCsv(text, { bom: true, columns: false, info: true, skip_empty_lines: true,
      max_record_size: 32768, relax_column_count: false }) as unknown as typeof records;
  } catch (error) {
    throw new ApiError(422, "INVALID_CSV", "Malformed CSV quoting, column count or record size.", {
      line: (error as { lines?: number }).lines,
    });
  }
  requireValue(records.length >= 2 && records.length <= 201, 422, "CSV_ROW_LIMIT", "Provide a header and 1–200 data rows.");
  const headers = records[0].record.map(header => header.trim());
  requireValue(new Set(headers).size === headers.length && headers.every(header => allowedHeaders.includes(header)) &&
    requiredHeaders.every(header => headers.includes(header)), 422, "CSV_HEADERS", "CSV headers are missing, duplicated or unsupported.");
  return records.slice(1).map((record, index) => ({
    row: index + 2, line: record.info.lines,
    data: Object.fromEntries(headers.map((header, column) => [header, record.record[column].trim()])),
  }));
}

export function exportCsv(rows: Record<string, unknown>[], columns: string[]) {
  // Prefix formula-looking strings including leading whitespace/control characters.
  const safe = rows.map(row => Object.fromEntries(columns.map(column => {
    const value = row[column] ?? "";
    const text = typeof value === "string" ? value : String(value);
    return [column, /^[\s\u0000-\u001f]*[=+\-@\uff1d\uff0b\uff0d\uff20]/u.test(text) ? `'${text}` : text];
  })));
  return stringify(safe, { header: true, columns, bom: true, quoted: true, escape_formulas: true });
}
