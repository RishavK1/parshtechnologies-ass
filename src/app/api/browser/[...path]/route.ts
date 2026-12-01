import { createBrowserHandler } from "../../../../server/browser/handler.ts";

export const runtime = "nodejs";
// Keep database round trips in the same region as the Mumbai Supabase pooler.
export const preferredRegion = "bom1";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
let browser: ReturnType<typeof createBrowserHandler> | undefined;
async function handle(request: Request) {
  browser ??= createBrowserHandler();
  return browser.handle(request);
}
export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
