"use client";

import type { Membership, Profile } from "../../workspace/api";
import { Empty, Notice } from "../../workspace/ui";
import { WorkspaceLink } from "../../workspace/navigation";
import { Browse, ProductDetail, Suppliers } from "./discovery";
import { Cart } from "./cart";
import { QuickOrder } from "./quick-order";
import { SavedLists } from "./saved-lists";
import "./catalogue.css";

type Props = {
  company?: Membership; profile?: Profile; section: "catalogue" | "suppliers" | "saved-lists" | "cart" | "quick-order"; segments: string[];
};
export function BuyerCatalogue(props: Props) {
  return <div className="p2-catalogue-view"><CatalogueContent {...props} /></div>;
}
function CatalogueContent({ company, section, segments }: Props) {
  if (company && company.kind !== "buyer") return <Empty title="Use a buyer workspace">Select a buyer business for procurement tools.</Empty>;
  if (section === "catalogue") return segments[0] ? <ProductDetail key={segments[0]} company={company?.company_id} id={segments[0]} /> : <Browse company={company?.company_id} />;
  if (section === "suppliers") return <Suppliers key={segments[0] ?? "directory"} company={company?.company_id} id={segments[0]} />;
  if (!company) return <Notice>Choose a buyer workspace to use procurement tools. <WorkspaceLink href="/workspaces">Choose workspace</WorkspaceLink></Notice>;
  if (section === "cart") return <Cart company={company.company_id} />;
  if (section === "quick-order") return <QuickOrder company={company.company_id} />;
  return <SavedLists key={segments[0] ?? "lists"} company={company.company_id} id={segments[0]} />;
}
