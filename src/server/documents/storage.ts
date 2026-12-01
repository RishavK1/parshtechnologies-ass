import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import type { Config } from "../config.ts";
import { ApiError, requireValue } from "../shared/errors.ts";
import { cloudStorage } from "../supabase/storage.ts";
import { supabaseConfig } from "../supabase/client.ts";

export function documentStorage(config: Config) {
  if (config.authMode === "supabase") {
    const cloud = cloudStorage(config, supabaseConfig(config).documentsBucket);
    function valid(key: string) {
      requireValue(/^(orders|checkouts)\/[a-f0-9-]{36}\/v[1-9]\d*\/(?:[a-f0-9-]{36}\/)?[A-Za-z0-9_.-]+\.pdf$/.test(key),
        422, "INVALID_OBJECT_KEY", "Invalid document storage key.");
      return key;
    }
    return {
      put: async (key: string, bytes: Uint8Array) => { await cloud.put(valid(key), bytes, "application/pdf"); },
      get: async (key: string) => cloud.get(valid(key)),
    };
  }
  const root = resolve(config.storagePath, "documents");
  function path(key: string) {
    requireValue(/^(orders|checkouts)\/[a-f0-9-]{36}\/v[1-9]\d*\/(?:[a-f0-9-]{36}\/)?[A-Za-z0-9_.-]+\.pdf$/.test(key),
      422, "INVALID_OBJECT_KEY", "Invalid document storage key.");
    const result = resolve(root, key);
    requireValue(result.startsWith(root + sep), 422, "INVALID_OBJECT_KEY", "Invalid document path.");
    requireValue(config.environment !== "production" && process.env.NODE_ENV !== "production",
      503, "STORAGE_NOT_CONNECTED", "Connect cloud document storage before deployment.");
    return result;
  }
  return {
    async put(key: string, bytes: Uint8Array) {
      const target = path(key);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const temporary = `${target}.${randomUUID()}.tmp`;
      await writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
      await rename(temporary, target);
    },
    async get(key: string) {
      try { return await readFile(path(key)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new ApiError(503, "FILE_UNAVAILABLE", "Document bytes are unavailable; an administrator can retry generation.");
        throw error;
      }
    },
  };
}
