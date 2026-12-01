import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Config } from "../config.ts";
import { ApiError, requireValue } from "../shared/errors.ts";
import { cloudStorage } from "../supabase/storage.ts";
import { supabaseConfig } from "../supabase/client.ts";

export interface FileStorage {
  put(id: string, bytes: Uint8Array, mime?: string): Promise<string>;
  get(id: string): Promise<Buffer>;
  remove(id: string): Promise<void>;
}

export function fileStorage(config: Config): FileStorage {
  if (config.authMode !== "supabase") return localStorage(config);
  const cloud = cloudStorage(config, supabaseConfig(config).filesBucket);
  function key(id: string) {
    requireValue(/^[a-f0-9-]{36}$/.test(id), 422, "INVALID_FILE_ID", "Invalid storage identifier.");
    return `${id}.bin`;
  }
  return {
    put: async (id, bytes, mime) => cloud.put(key(id), bytes, mime),
    get: async id => cloud.get(key(id)),
    remove: async id => cloud.remove(key(id)),
  };
}

export function localStorage(config: Config): FileStorage {
  function path(id: string) {
    requireValue(/^[a-f0-9-]{36}$/.test(id), 422, "INVALID_FILE_ID", "Invalid storage identifier.");
    return join(config.storagePath, `${id}.bin`);
  }
  function allowed() {
    requireValue(config.environment !== "production" && process.env.NODE_ENV !== "production",
      503, "STORAGE_NOT_CONNECTED", "Cloud storage is not connected.");
  }
  return {
    async remove(id) {
      allowed();
      try { await unlink(path(id)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    },
    async put(id, bytes) {
      allowed();
      await mkdir(config.storagePath, { recursive: true, mode: 0o700 });
      const hash = createHash("sha256").update(bytes).digest("hex");
      try {
        await writeFile(path(id), bytes, { flag: "wx", mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const existing = await readFile(path(id));
        requireValue(createHash("sha256").update(existing).digest("hex") === hash, 409, "UPLOAD_CONFLICT", "Different bytes were already uploaded for this file.");
      }
      return hash;
    },
    async get(id) {
      allowed();
      try { return await readFile(path(id)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new ApiError(503, "FILE_UNAVAILABLE", "The stored file is unavailable.");
        throw error;
      }
    },
  };
}

export function checkContent(bytes: Uint8Array, mime: string) {
  const data = Buffer.from(bytes);
  let valid = false;
  if (mime === "application/pdf") valid = data.subarray(0, 5).toString() === "%PDF-";
  if (mime === "image/png") valid = data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  if (mime === "image/jpeg") valid = data[0] === 255 && data[1] === 216 && data[2] === 255;
  if (mime === "image/webp") valid = data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP";
  if (mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    valid = isBoundedWorkbook(data);
  }
  requireValue(valid, 422, "FILE_CONTENT_MISMATCH", "The file content does not match its declared type.");
}

// Inspect ZIP directory metadata only; never execute/extract spreadsheet contents.
function isBoundedWorkbook(data: Buffer): boolean {
  if (data.length < 22) return false;
  if (data.readUInt32LE(0) !== 0x04034b50) return false;
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0 || data.readUInt16LE(end + 4) !== 0 || data.readUInt16LE(end + 6) !== 0) return false;
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  if (count < 1 || count > 5000 || offset >= end) return false;
  let totalSize = 0;
  const names = new Set<string>();
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) return false;
    const flags = data.readUInt16LE(offset + 8);
    const size = data.readUInt32LE(offset + 24);
    const compressed = data.readUInt32LE(offset + 20);
    const nameSize = data.readUInt16LE(offset + 28);
    const next = offset + 46 + nameSize + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
    if (next > end || flags & 1 || size > 25 * 1024 * 1024 || size > Math.max(1, compressed) * 200) return false;
    const name = data.subarray(offset + 46, offset + 46 + nameSize).toString("utf8");
    if (name.includes("..") || name.startsWith("/") || name.includes("\\") || /vbaproject|activex|\.exe$/i.test(name) || names.has(name)) return false;
    names.add(name);
    totalSize += size;
    if (totalSize > 50 * 1024 * 1024) return false;
    offset = next;
  }
  return names.has("[Content_Types].xml") && names.has("xl/workbook.xml");
}
