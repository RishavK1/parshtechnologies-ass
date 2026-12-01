"use client";

import dynamic from "next/dynamic";
import { Brand, Loading } from "../workspace/ui";
import { WorkspaceLink as Link } from "../workspace/navigation";

const BuyerCatalogue = dynamic(() => import("./catalogue").then(module => module.BuyerCatalogue), { loading: Loading });
export function PublicMarketplace({ section, segments }: { section: "catalogue" | "suppliers"; segments: string[] }) {
  return <div className="p2-public">
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="p2-public-header"><Brand /><nav aria-label="Marketplace"><Link href="/catalogue" aria-current={section === "catalogue" ? "page" : undefined}>Products</Link><Link href="/suppliers" aria-current={section === "suppliers" ? "page" : undefined}>Suppliers</Link></nav><Link className="button button-primary" href="/workspaces">Your workspace</Link></header>
    <main id="main" className="p2-public-main"><div className="app-page-heading"><div><h1>{section === "catalogue" ? "Find your next supply." : "Meet your next supplier."}</h1><p>Published products and supplier details. Sign in to save, request a quote or buy.</p></div></div><BuyerCatalogue section={section} segments={segments} /></main>
    <footer className="p2-public-footer">PT Market assessment demonstration. Razorpay Test Mode only.</footer>
  </div>;
}
