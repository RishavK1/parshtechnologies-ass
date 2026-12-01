import type { Db } from "../database.ts";
import type { Context } from "../http/router.ts";
import { parse, requireValue } from "./errors.ts";
import { id, pageQuery, pageResult } from "./validation.ts";

export function param(context: Context, key: string): string {
  return parse(id, context.params[key]);
}

export async function one(db: Db, sql: string, values: unknown[] = []) {
  const result = await db.query(sql, values);
  requireValue(result.rows[0], 404, "NOT_FOUND", "Record not found.");
  return result.rows[0];
}

// Only callers provide SQL fragments; request values always use placeholders.
export async function paginate(db: Db, sql: string, values: unknown[], query: Record<string, string>) {
  const { page, limit } = parse(pageQuery, query);
  const count = await db.query(`SELECT count(*)::integer AS total FROM (${sql}) results`, values);
  const result = await db.query(`${sql} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, limit, (page - 1) * limit]);
  return pageResult(result.rows, count.rows[0].total, page, limit);
}
