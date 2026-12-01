import { createServer } from "node:http";
import { Readable } from "node:stream";
import { createApp } from "../src/server/app.ts";

if (process.env.APP_ENV === "production") throw new Error("Use the Next.js production server, not the local API harness.");
const app = createApp();
const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url ?? "/", "http://127.0.0.1");
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(",") : value);
    }
    const init: RequestInit & { duplex?: string } = { method: incoming.method, headers };
    if (!["GET", "HEAD"].includes(incoming.method ?? "")) {
      init.body = Readable.toWeb(incoming) as ReadableStream<Uint8Array>;
      init.duplex = "half";
    }
    const response = await app.handle(new Request(url, init));
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    outgoing.writeHead(500, { "content-type": "application/json" });
    outgoing.end(JSON.stringify({ error: { code: "SERVER_ERROR", message: "Request failed." } }));
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 10000;
server.listen(Number(process.env.PORT ?? 3001), "127.0.0.1", () => console.log("PT Market API listening on localhost."));

async function stop() {
  server.close(async () => { await app.close(); process.exit(0); });
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
