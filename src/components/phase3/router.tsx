"use client";

import dynamic from "next/dynamic";
import type { Membership, Profile } from "../workspace/api";
import { Empty, Loading } from "../workspace/ui";

const Imports = dynamic(() => import("./imports").then(module => module.ImportScreens), { loading: Loading });
const Management = dynamic(() => import("./admin").then(module => module.AdminManagement), { loading: Loading });
const Operations = dynamic(() => import("./operations").then(module => module.OperationsScreens), { loading: Loading });
const Reports = dynamic(() => import("./reports").then(module => module.ReportScreens), { loading: Loading });

export const phaseThreeBuyerSections = ["imports"];
export const phaseThreeSupplierSections = ["imports", "settlements", "reports"];
export const phaseThreeAdminSections = ["users", "businesses", "categories", "commissions", "audit", "disputes", "reconciliation", "settlements", "operations", "documents", "reports"];

export function PhaseThreeView({ company, profile, section, segments }: { company?: Membership; profile: Profile; section: string; segments: string[] }) {
  if (!company && !profile.is_admin) return <Empty title="Workspace access required">Choose a business or an authorised administration workspace.</Empty>;
  if (section === "imports" && company) return <Imports company={company} profile={profile} segments={segments} />;
  if (section === "reports") return <Reports company={company} profile={profile} />;
  if (["users", "businesses", "categories", "commissions", "audit"].includes(section) && profile.is_admin && !company) return <Management profile={profile} section={section} segments={segments} />;
  if (["disputes", "reconciliation", "settlements", "operations", "documents"].includes(section)) return <Operations company={company} profile={profile} section={section} segments={segments} />;
  return <Empty title="This workflow is not available here">Switch to an authorised workspace.</Empty>;
}
