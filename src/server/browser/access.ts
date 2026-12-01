import { routes } from "../app.ts";

// The browser adapter delegates to registered business handlers, never to an
// arbitrary URL. Provider webhooks, workers and undelivered admin tools stay out.
function included(template: string) {
  if (template.startsWith("/admin/")) return template === "/admin/dashboard" ||
    template.startsWith("/admin/verifications") || template.startsWith("/admin/checkouts") ||
    template === "/admin/disputes/:disputeId/resolve";
  if (template.startsWith("/supplier/")) return ["/supplier/profile", "/supplier/terms", "/supplier/dashboard"].includes(template) ||
    template.startsWith("/supplier/products");
  if (template.startsWith("/auth/")) return ["/auth/password", "/auth/logout"].includes(template);
  return /^\/(?:me|companies|files|categories|products|suppliers|saved-lists|cart|rfqs|offers|direct-quotations|commercial-acceptances|checkouts|orders|disputes)(?:\/|$)/.test(template) ||
    ["/pricing/preview", "/payments/verify", "/buyer/dashboard", "/documents/:documentId/download"].includes(template);
}
const operations = routes.filter(item => included(item.path)).map(item => ({
  method: item.method,
  pattern: new RegExp("^" + item.path.split("/").map(part => part.startsWith(":") ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("/") + "$"),
}));
export function browserOperationAllowed(method: string, path: string) {
  return operations.some(operation => operation.method === method && operation.pattern.test(path));
}
export function publicBrowserOperation(method: string, path: string) {
  return method === "GET" && (/^\/(?:categories|products|suppliers)(?:\/[^/]+)?$/.test(path) || /^\/files\/[^/]+\/download$/.test(path)) ||
    method === "POST" && path === "/pricing/preview";
}
