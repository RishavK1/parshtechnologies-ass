import type { Config } from "./config.ts";
import { readConfig } from "./config.ts";
import { createPool } from "./database.ts";
import { createHandler } from "./http/router.ts";
import { accountRoutes } from "./accounts/routes.ts";
import { catalogueRoutes } from "./catalogue/routes.ts";
import { pricingRoutes } from "./pricing/routes.ts";
import { fileRoutes } from "./files/routes.ts";
import { createLocalPaymentProvider } from "./payments/provider.ts";
import { buyingRoutes } from "./buying/routes.ts";
import { rfqRoutes } from "./rfqs/routes.ts";
import { checkoutRoutes } from "./checkout/routes.ts";
import { paymentRoutes } from "./payments/routes.ts";
import { orderRoutes } from "./orders/routes.ts";
import { disputeRoutes } from "./orders/disputes.ts";
import { documentRoutes } from "./documents/routes.ts";
import { importRoutes } from "./imports/routes.ts";
import { jobRoutes } from "./jobs/routes.ts";
import { reportRoutes } from "./reports/routes.ts";

export const routes = [
  ...accountRoutes, ...catalogueRoutes, ...pricingRoutes, ...fileRoutes,
  ...buyingRoutes, ...rfqRoutes, ...checkoutRoutes, ...paymentRoutes,
  ...orderRoutes, ...disputeRoutes, ...documentRoutes, ...importRoutes,
  ...jobRoutes, ...reportRoutes,
];

export function createApp(config: Config = readConfig()) {
  if (config.paymentSecret && !config.paymentProvider && config.environment !== "production" && process.env.NODE_ENV !== "production") {
    config = { ...config, paymentProvider: createLocalPaymentProvider(config.paymentSecret) };
  }
  const pool = createPool(config);
  return { handle: createHandler(pool, config, routes), close: () => pool.end() };
}
