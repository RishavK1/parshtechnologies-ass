// One explicit local invocation only; no recurring automation is installed.
export {};
const secret = process.env.JOBS_WORKER_SECRET;
if (!secret || secret.length < 32) throw new Error("JOBS_WORKER_SECRET must be configured.");
if (process.env.APP_ENV === "production") throw new Error("This helper is for the local API only.");
const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid local port.");
const response = await fetch(`http://127.0.0.1:${port}/api/v1/internal/jobs/run`, {
  method: "POST", headers: { "content-type": "application/json", "x-worker-secret": secret },
  body: JSON.stringify({ limit: 10 }), signal: AbortSignal.timeout(30000),
});
console.log(JSON.stringify(await response.json(), null, 2));
if (!response.ok) process.exitCode = 1;
