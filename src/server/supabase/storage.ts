import { createHash } from "node:crypto";
import type { Config } from "../config.ts";
import { ApiError, requireValue } from "../shared/errors.ts";
import { supabaseRequest } from "./client.ts";

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function cloudStorage(config: Config, bucket: string) {
  function objectPath(key: string) {
    requireValue(key.length <= 512 && !key.includes("..") && /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(key),
      422, "INVALID_OBJECT_KEY", "Invalid storage key.");
    return `/storage/v1/object/${encodeURIComponent(bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;
  }
  async function get(key: string) {
    const path = objectPath(key).replace("/object/", "/object/authenticated/");
    const response = await supabaseRequest(config, path, {}, true);
    if (!response.ok) {
      if (response.status === 404 || response.status === 400) {
        throw new ApiError(503, "FILE_UNAVAILABLE", "Stored bytes are unavailable; an administrator can retry generation.");
      }
      throw new ApiError(503, "STORAGE_UNAVAILABLE", "Private storage is unavailable.");
    }
    const reader = response.body?.getReader();
    requireValue(reader, 503, "FILE_UNAVAILABLE", "Stored bytes are unavailable.");
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.length;
      if (length > 10 * 1024 * 1024) {
        await reader.cancel();
        throw new ApiError(503, "FILE_CORRUPT", "Stored bytes exceed the allowed size.");
      }
      chunks.push(part.value);
    }
    return Buffer.concat(chunks, length);
  }
  return {
    get,
    async put(key: string, bytes: Uint8Array, mime = "application/octet-stream") {
      requireValue(bytes.byteLength <= 10 * 1024 * 1024, 413, "BODY_TOO_LARGE", "The file is too large.");
      const response = await supabaseRequest(config, objectPath(key), {
        method: "POST", headers: { "content-type": mime, "x-upsert": "false", "cache-control": "no-store" },
        body: new Uint8Array(bytes),
      }, true);
      if (!response.ok) {
        // Only a confirmed duplicate can be recovered by comparing immutable bytes.
        const error = await response.json().catch(() => ({}));
        const duplicate = response.status === 409 || error.statusCode === "409" || error.error === "Duplicate";
        if (!duplicate) throw new ApiError(503, "STORAGE_UNAVAILABLE", "Private upload could not be confirmed.");
        requireValue(hash(await get(key)) === hash(bytes), 409, "UPLOAD_CONFLICT", "Different bytes already exist for this object.");
      }
      return hash(bytes);
    },
    async remove(key: string) {
      objectPath(key);
      const response = await supabaseRequest(config, `/storage/v1/object/${encodeURIComponent(bucket)}`, {
        method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefixes: [key] }),
      }, true);
      requireValue(response.ok, 503, "STORAGE_UNAVAILABLE", "Private storage cleanup could not be confirmed.");
    },
  };
}
