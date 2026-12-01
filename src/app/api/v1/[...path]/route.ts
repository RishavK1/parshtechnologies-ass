import { createApp } from "../../../../server/app.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Initialised lazily so build-time route discovery does not open database sockets.
let app: ReturnType<typeof createApp> | undefined;
async function handle(request: Request) {
  app ??= createApp();
  return app.handle(request);
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
