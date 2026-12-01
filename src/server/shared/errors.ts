import { z } from "zod";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function requireValue(condition: unknown, status: number, code: string, message: string): asserts condition {
  if (!condition) throw new ApiError(status, code, message);
}

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  checkObjectKeys(input);
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ApiError(422, "VALIDATION_ERROR", "Check the supplied fields.", result.error.issues.map(issue => ({
      field: issue.path.join("."), message: issue.message,
    })));
  }
  return result.data;
}

function checkObjectKeys(value: unknown, depth = 0): void {
  if (value === null || typeof value !== "object") return;
  if (depth > 20) throw new ApiError(422, "VALIDATION_ERROR", "The input is nested too deeply.");
  for (const key of Object.keys(value)) {
    if (["__proto__", "prototype", "constructor"].includes(key)) {
      throw new ApiError(422, "VALIDATION_ERROR", "Reserved object keys are not allowed.");
    }
    checkObjectKeys((value as Record<string, unknown>)[key], depth + 1);
  }
}

export function safeError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const code = (error as { code?: string })?.code;
  if (code === "23505") return new ApiError(409, "ALREADY_EXISTS", "This record already exists.");
  if (code === "23503") return new ApiError(409, "REFERENCE_CONFLICT", "A related record is missing or still in use.");
  if (code === "P0002") return new ApiError(409, "INSUFFICIENT_STOCK", "There is not enough available stock.");
  if (code === "23514" || code === "22P02" || code === "22003") {
    return new ApiError(422, "INVALID_VALUE", "A value violates a data rule.");
  }
  if (code === "42501") return new ApiError(403, "FORBIDDEN", "You cannot perform this operation.");
  if (code === "40001" || code === "40P01") {
    return new ApiError(409, "RETRY_REQUIRED", "The data changed concurrently. Please retry.");
  }
  if (code === "57014") return new ApiError(503, "DATABASE_BUSY", "The operation timed out. Please retry.");
  if (code?.startsWith("08") || code === "ECONNREFUSED") {
    return new ApiError(503, "DATABASE_UNAVAILABLE", "The database is unavailable.");
  }
  return new ApiError(500, "INTERNAL_ERROR", "The operation could not be completed.");
}
