"use client";

import type { Membership, Profile } from "../../workspace/api";
import { RfqScreens } from "./rfqs";
import { QuotationScreens } from "./quotations";
import { CheckoutScreens } from "./checkouts";
import "./trade.css";

export function TradeScreens({ company, profile, section, segments }: {
  company: Membership; profile: Profile; section: "rfqs" | "quotations" | "checkouts"; segments: string[];
}) {
  return <div className="p2-trade-view">{
    section === "rfqs" ? <RfqScreens key={`${company.company_id}-${segments.join("/")}`} company={company} segments={segments} /> :
    section === "quotations" ? <QuotationScreens key={`${company.company_id}-${segments.join("/")}`} company={company} segments={segments} /> :
    <CheckoutScreens key={`${company.company_id}-${segments.join("/")}`} company={company} profile={profile} segments={segments} />
  }</div>;
}
