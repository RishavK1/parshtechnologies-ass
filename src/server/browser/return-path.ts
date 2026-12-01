// Shared pure validation; this file contains no server credentials or Node imports.
export function safeReturnPath(value: string | null) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020]/.test(value)) return "/workspaces";
  try {
    const url = new URL(value, "https://pt.invalid");
    return url.origin === "https://pt.invalid" && !url.pathname.startsWith("/api/") &&
      !["/login", "/signup", "/auth/callback"].includes(url.pathname) ? url.pathname + url.search + url.hash : "/workspaces";
  } catch { return "/workspaces"; }
}
