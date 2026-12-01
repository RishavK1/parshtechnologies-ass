import { readFile } from "node:fs/promises";
import pg from "pg";
import { createApp } from "../src/server/app.ts";
import { readConfig } from "../src/server/config.ts";

export const access = JSON.parse(await readFile(".local/demo-access.json", "utf8")) as {
  ids: Record<string, string>; tokens: Record<string, string>; companies: Record<string, string>;
  products: Record<string, string>; categories: Record<string, string>;
};
export function testApp() {
  const config = readConfig();
  if (config.environment !== "test" || !config.databaseUrl.endsWith("/pt_market_test")) throw new Error("Tests require the isolated test database.");
  return createApp(config);
}
export async function request(app: ReturnType<typeof createApp>, method: string, path: string, actor?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (actor) headers.authorization = `Bearer ${access.tokens[actor]}`;
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const response = await app.handle(new Request(`http://localhost/api/v1${path}`, init));
  const payload = await response.json();
  return { status: response.status, data: payload.data, error: payload.error, requestId: payload.requestId };
}
export function ownerDb() {
  const url = process.env.MIGRATION_DATABASE_URL!;
  if (!url.endsWith("/pt_market_test")) throw new Error("Owner tests require the test database.");
  return new pg.Client({ connectionString: url, password: new URL(url).password });
}
