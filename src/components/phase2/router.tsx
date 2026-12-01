"use client";

import dynamic from "next/dynamic";
import type { Membership, Profile } from "../workspace/api";
import { Empty, Loading } from "../workspace/ui";

const SupplierTools = dynamic(() => import("./supplier").then(module => module.SupplierTools), { loading: Loading });
const BuyerCatalogue = dynamic(() => import("./catalogue").then(module => module.BuyerCatalogue), { loading: Loading });
const TradeScreens = dynamic(() => import("./trade").then(module => module.TradeScreens), { loading: Loading });
const OrderScreens = dynamic(() => import("./orders").then(module => module.OrderScreens), { loading: Loading });

export const buyerSections = ["catalogue", "suppliers", "saved-lists", "cart", "quick-order", "rfqs", "quotations", "checkouts", "orders", "disputes"];
export const supplierSections = ["products", "inventory", "supplier-profile", "delivery", "rfqs", "orders", "disputes"];
export const adminSections = ["orders", "funding", "disputes"];

export function PhaseTwoView({ company, profile, section, segments }: { company?: Membership; profile: Profile; section: string; segments: string[] }) {
  if (section === "orders" || section === "disputes" || section === "funding") return <OrderScreens company={company} profile={profile} section={section} segments={segments} />;
  if (!company) return <Empty title="Choose a business workspace.">This workflow belongs to a buyer or supplier business.</Empty>;
  if (company.kind === "supplier" && (section === "products" || section === "inventory" || section === "supplier-profile" || section === "delivery")) {
    if (company.role !== "owner") return <Empty title="Business owner access required.">Catalogue, inventory and supplier settings are managed by your business owners.</Empty>;
    return <SupplierTools company={company} profile={profile} section={section} segments={segments} />;
  }
  if (section === "rfqs" || section === "quotations" || section === "checkouts") return <TradeScreens company={company} profile={profile} section={section} segments={segments} />;
  if (company.kind === "buyer" && (section === "catalogue" || section === "suppliers" || section === "saved-lists" || section === "cart" || section === "quick-order")) return <BuyerCatalogue company={company} profile={profile} section={section} segments={segments} />;
  return <Empty title="This workflow isn’t available in this workspace.">Switch to a business with the appropriate role.</Empty>;
}
