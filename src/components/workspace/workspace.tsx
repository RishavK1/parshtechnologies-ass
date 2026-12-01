"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { WorkspaceLink as Link, WorkspaceNavigation, useWorkspacePending, useWorkspaceStalled } from "./navigation";
import { api, message, RequestError } from "./api";
import type { Profile } from "./api";
import { ActionForm, Brand, Empty, Field, Loading, Notice, Panel, PasswordField, Status } from "./ui";
import { Icon } from "../home/icons";
import { BusinessSettings } from "./business-settings";
import { VerificationScreen, AdminVerifications } from "./verification";
import { PhaseTwoView, buyerSections, supplierSections, adminSections } from "../phase2/router";
import { WorkspaceDashboard } from "../phase2/dashboard";
import { requestNavigation } from "./guard";

const titles: Record<string, string> = { overview: "Overview", business: "Business details", addresses: "Addresses", team: "Team & approvers", verification: "Business verification", account: "Your account", verifications: "Verification reviews", catalogue: "Product catalogue", suppliers: "Supplier directory", "saved-lists": "Saved lists", cart: "Your cart", "quick-order": "Quick order", products: "Your products", inventory: "Inventory", "supplier-profile": "Public supplier profile", delivery: "Delivery terms", rfqs: "Quotation requests", quotations: "Purchase quotations", checkouts: "Checkout", orders: "Orders", disputes: "Order dispute", funding: "Funding reviews" };
const nav = [["overview", "Overview", "layers"], ["business", "Business details", "box"], ["addresses", "Addresses", "truck"], ["team", "Team & approvers", "users"], ["verification", "Verification", "shield"]] as const;
const buyerNav = [["overview", "Overview", "layers"], ["catalogue", "Catalogue", "search"], ["suppliers", "Suppliers", "users"], ["saved-lists", "Saved lists", "document"], ["cart", "Cart", "box"], ["quick-order", "Quick order", "plus"], ["rfqs", "Quotation requests", "message"], ["quotations", "Purchase quotations", "document"], ["checkouts", "Checkouts", "box"], ["orders", "Orders", "truck"]] as const;
const supplierNav = [["overview", "Overview", "layers"], ["products", "Products", "box"], ["inventory", "Inventory", "sliders"], ["rfqs", "Quotation requests", "message"], ["orders", "Orders", "truck"], ["supplier-profile", "Public profile", "users"], ["delivery", "Delivery terms", "document"]] as const;

export function Workspace() {
  return <WorkspaceNavigation><WorkspaceContent /></WorkspaceNavigation>;
}
function WorkspaceContent() {
  const pathname = usePathname();
  const router = useRouter();
  const segments = pathname.split("/").filter(Boolean).slice(1);
  const pending = useWorkspacePending();
  const stalled = useWorkspaceStalled();
  const [profile, setProfile] = useState<Profile | null>(null), [error, setError] = useState(""), [mobile, setMobile] = useState(false);
  const id = segments[0], page = segments[1] ?? "overview";
  const admin = id === "admin", account = id === "account";
  const company = profile?.memberships.find(item => item.company_id === id);
  async function reload() { setProfile(await api<Profile>("/me")); }
  useEffect(() => { setMobile(false); }, [pathname]);
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => { if (event.persisted) location.reload(); };
    window.addEventListener("pageshow", restore);
    const channel = new BroadcastChannel("pt-market-auth");
    channel.onmessage = event => {
      if (event.data === "signed-out") { setProfile(null); location.replace("/login"); }
    };
    return () => { window.removeEventListener("pageshow", restore); channel.close(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    // Revalidate permissions in the background without discarding the shell.
    api<Profile>("/me", { signal: controller.signal }).then(value => { setProfile(value); setError(""); }).catch(err => {
      if (controller.signal.aborted) return;
      if (err instanceof RequestError && err.status === 401) location.replace("/login?returnTo=" + encodeURIComponent(location.pathname));
      else setError(message(err));
    });
    return () => controller.abort();
  }, [pathname]);
  if (error && !profile) return <div className="workspace-picker"><Brand /><Notice tone="error" title="Unable to open your workspace">{error}</Notice><a href="/login" className="button button-secondary">Back to sign in</a></div>;
  if (!profile) return <div className="workspace-picker"><Brand /><Loading /></div>;
  if (!id || id === "new") return <div className="workspace-picker">
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="picker-header"><Brand /><Link className="text-button" href="/workspaces/account">Your account</Link></header>
    <main id="main"><div className="app-page-heading"><div><h1>{id === "new" ? "Set up your business." : `Welcome, ${profile.display_name.split(" ")[0]}.`}</h1><p>{id === "new" ? "Choose how your business will use PT Market." : "Choose a workspace to get started."}</p></div>{id !== "new" && <Link href="/workspaces/new" className="button button-primary">Add a business</Link>}</div>
      {id === "new" ? <Panel title="Business registration" description="You’ll be the owner. Business verification comes next.">
        <ActionForm submit="Create business" onSave={async data => {
          const result = await api<{ id: string }>("/companies", { method: "POST", body: { kind: data.get("kind"), name: data.get("name"), tax_id: data.get("tax_id") || null, tax_display: data.get("tax_display") } });
          await reload();
          router.push(`/workspaces/${result.id}/verification`);
        }}>
          <div className="app-field"><label htmlFor="kind">Business type</label><select id="kind" name="kind" required><option value="buyer">Buyer: source products for my business</option><option value="supplier">Supplier: sell to other businesses</option></select><span className="field-hint">Business type cannot be changed after registration.</span></div>
          <Field label="Legal business name" name="name" autoComplete="organization" required maxLength={160} />
          <Field label="Tax registration number" name="tax_id" maxLength={40} hint="Optional now. Use your registered business details." />
          <div className="app-field"><label htmlFor="tax_display">Price display preference</label><select id="tax_display" name="tax_display"><option value="exclusive">Excluding tax</option><option value="inclusive">Including tax</option></select></div>
        </ActionForm><Link href="/workspaces" className="text-button">Back to workspaces</Link>
      </Panel> : <div className="workspace-list">
        {profile.is_admin && <Link href="/workspaces/admin" className="workspace-choice"><div className="workspace-initial"><Icon name="shield" /></div><div><h2>Platform administration</h2><p>Verification reviews and operational overview</p></div><Icon name="arrow" /></Link>}
        {profile.memberships.map(item => <Link className="workspace-choice" key={item.id} href={`/workspaces/${item.company_id}`}><div className="workspace-initial">{item.name.slice(0, 1)}</div><div><h2>{item.name}</h2><p>{item.kind === "buyer" ? "Buyer" : "Supplier"} workspace <span className="workspace-role">{item.role}</span></p><Status value={item.company_status === "suspended" ? "suspended" : item.verification_status} /></div><Icon name="arrow" /></Link>)}
        {!profile.memberships.length && !profile.is_admin && <Empty title="Your business starts here." action={<Link className="button button-primary" href="/workspaces/new">Register your business</Link>}>Create a buyer or supplier workspace, or ask an existing owner to add your account.</Empty>}
      </div>}
    </main><a className="text-button" href="/">Back to marketplace</a>
  </div>;
  const denied = (admin && !profile.is_admin) || (!admin && !account && !company) || segments.length > 5;
  const activePage = account ? "account" : page;
  const primaryLinks = admin ? [["overview", "Overview", "layers"], ["verifications", "Verification reviews", "shield"], ["orders", "Orders", "truck"], ["funding", "Funding reviews", "document"]] as const : company?.kind === "supplier" ? supplierNav : buyerNav;
  const links = admin ? primaryLinks : [...primaryLinks, ...nav.slice(1)];
  const phaseTwo = (admin ? adminSections : company?.kind === "supplier" ? supplierSections : buyerSections).includes(activePage);
  return <div className="app-workspace">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="workspace-sidebar"><Brand /><Link className="workspace-switch" href="/workspaces"><span className="workspace-initial">{admin ? "PT" : (company?.name ?? profile.display_name).slice(0, 1)}</span><span><strong>{admin ? "Administration" : company?.name ?? "Personal account"}</strong><small>{admin ? "Platform workspace" : company ? `${company.kind} workspace` : "Account settings"}</small></span><Icon name="chevron" /></Link>
      <nav aria-label="Workspace navigation">{!account && <WorkspaceMenu links={links} activePage={activePage} base={`/workspaces/${id}`} supplier={company?.kind === "supplier"} admin={admin} />}</nav>
      <div className="sidebar-bottom"><Link href="/" className="sidebar-link"><Icon name="search" />Marketplace</Link><Link href="/workspaces/account" className="sidebar-link" aria-current={account ? "page" : undefined}><Icon name="users" />{profile.display_name}</Link><SignOut /></div>
    </aside>
    <div className="workspace-body"><header className="workspace-topbar"><button className="icon-button mobile-workspace-toggle" type="button" aria-label="Open workspace navigation" aria-expanded={mobile} onClick={() => setMobile(true)}><Icon name="menu" /></button><span>{admin ? "Platform" : company?.kind === "supplier" ? "Supplier workspace" : account ? "Account" : "Buyer workspace"}<span className="breadcrumb-separator">/</span>{titles[activePage] ?? "Workspace"}</span><Link href="/workspaces" className="text-button">Switch workspace</Link></header>
      <main id="main" className={`workspace-main${["business", "account"].includes(activePage) ? " workspace-main-settings" : ""}`} aria-busy={pending}>
        <div className="app-page-heading"><div><h1>{titles[activePage] ?? "Workspace"}</h1><p>{admin ? "Keep business onboarding moving." : company?.name ?? "Manage your personal details and security."}</p></div>{company && <Status value={company.verification_status} />}</div>
        {error && <Notice tone="error">{error}</Notice>}
        {stalled && <Notice tone="error" title="This page could not be opened">Navigation took longer than expected. Your workspace is still available. <button type="button" className="button button-secondary" onClick={async () => { if (await requestNavigation()) location.assign(stalled); }}>Retry page</button></Notice>}
        {pending ? <Loading /> : <div key={pathname} className="workspace-view">{denied ? <Empty title="This workspace isn’t available." action={<Link href="/workspaces" className="button button-primary">Choose a workspace</Link>}>You may not have access, or the workspace address may be incorrect.</Empty> :
        company?.company_status === "suspended" ? <Notice tone="error" title="This business is suspended.">Workspace actions are unavailable. Contact the platform administrator for a review.</Notice> :
        account ? <Account profile={profile} reload={reload} /> :
        activePage === "overview" ? <WorkspaceDashboard profile={profile} company={company} admin={admin} /> :
        phaseTwo ? <PhaseTwoView company={company} profile={profile} section={activePage} segments={segments.slice(2)} /> :
        admin && activePage === "verifications" ? <AdminVerifications profile={profile} verificationId={segments[2]} /> :
        company && activePage === "verification" ? <VerificationScreen company={company} reload={reload} /> :
        company && ["business", "addresses", "team"].includes(activePage) ? <BusinessSettings page={activePage} company={company} reload={reload} /> :
        <Empty title="Page not found." action={<Link className="button button-secondary" href={`/workspaces/${id}`}>Back to overview</Link>}>Choose a page from your workspace navigation.</Empty>}</div>}
      </main>
    </div>
    {mobile && <MobileNavigation onClose={() => setMobile(false)}><Brand /><nav aria-label="Mobile workspace navigation">{!account && <WorkspaceMenu links={links} activePage={activePage} base={`/workspaces/${id}`} supplier={company?.kind === "supplier"} admin={admin} onSelect={() => setMobile(false)} />}<Link href="/workspaces" onNavigate={() => setMobile(false)}>Switch workspace</Link><Link href="/workspaces/account" onNavigate={() => setMobile(false)}>Your account</Link><Link href="/" onNavigate={() => setMobile(false)}>Marketplace</Link></nav><SignOut /></MobileNavigation>}
  </div>;
}

type MenuLink = readonly [string, string, React.ComponentProps<typeof Icon>["name"]];
function WorkspaceMenu({ links, activePage, base, supplier, admin, onSelect }: { links: readonly MenuLink[]; activePage: string; base: string; supplier: boolean; admin: boolean; onSelect?: () => void }) {
  const groups = supplier ? [
    { key: "catalogue", label: "Catalogue", icon: "box" as const, pages: ["products", "inventory"] },
    { key: "settings", label: "Business settings", icon: "sliders" as const, pages: ["supplier-profile", "delivery", "business", "addresses", "team", "verification"] },
  ] : [
    { key: "sourcing", label: "Sourcing", icon: "search" as const, pages: ["catalogue", "suppliers", "saved-lists"] },
    { key: "purchasing", label: "Purchasing", icon: "box" as const, pages: ["cart", "quick-order", "quotations", "checkouts"] },
    { key: "settings", label: "Business settings", icon: "sliders" as const, pages: ["business", "addresses", "team", "verification"] },
  ];
  const activeGroup = groups.find(group => group.pages.includes(activePage))?.key ?? "";
  const [open, setOpen] = useState(activeGroup);
  const generated = useId();
  useEffect(() => { setOpen(activeGroup); }, [activeGroup, activePage]);
  const item = ([key, label, icon]: MenuLink) => <Link key={key} href={`${base}/${key}`} onNavigate={onSelect} aria-current={activePage === key ? "page" : undefined}><Icon name={icon} />{label}</Link>;
  if (admin) return <>{links.map(item)}</>;
  const group = (key: string) => {
    const value = groups.find(entry => entry.key === key)!;
    const expanded = open === key;
    const panelId = `${generated}-${key}`;
    return <div className="workspace-menu-group" key={key}>
      <button type="button" className="workspace-group-toggle" aria-expanded={expanded} aria-controls={panelId} data-active={activeGroup === key || undefined} onClick={() => setOpen(expanded ? "" : key)}><Icon name={value.icon} /><span>{value.label}</span><Icon name="chevron" className="workspace-group-chevron" /></button>
      <div id={panelId} className="workspace-submenu" hidden={!expanded}>{links.filter(link => value.pages.includes(link[0])).map(item)}</div>
    </div>;
  };
  return <>{links.filter(link => link[0] === "overview").map(item)}{supplier ? group("catalogue") : <>{group("sourcing")}{group("purchasing")}</>}{links.filter(link => ["rfqs", "orders"].includes(link[0])).map(item)}{group("settings")}</>;
}

function MobileNavigation({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return <MobileDialog onClose={onClose}>{children}</MobileDialog>;
}
function MobileDialog({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; ref.current?.showModal(); return () => { previous?.focus(); }; }, []);
  return <dialog ref={ref} className="workspace-drawer" aria-label="Workspace navigation" onClose={onClose}><button type="button" className="icon-button drawer-close" aria-label="Close navigation" onClick={onClose}><Icon name="close" /></button>{children}</dialog>;
}
function SignOut() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  return <div><button type="button" className="sidebar-link" disabled={busy} onClick={async () => { if (!await requestNavigation()) return; setBusy(true); try { await api("/auth/logout", { method: "POST" }); location.assign("/login"); } catch (err) { setError(message(err)); setBusy(false); } }}>{busy ? "Signing out…" : "Sign out"}</button>{error && <Notice tone="error">{error}</Notice>}</div>;
}
function Account({ profile, reload }: { profile: Profile; reload: () => Promise<void> }) {
  return <div className="settings-stack"><Panel title="Personal details" description="Your name is visible to other members of your businesses."><ActionForm onSave={async data => { await api("/me", { method: "PATCH", body: { display_name: data.get("display_name") } }); await reload(); }}><Field label="Your name" name="display_name" defaultValue={profile.display_name} required maxLength={160} /><Field label="Account ID" value={profile.id} readOnly hint="Share this ID with a business owner to join an existing team." /></ActionForm></Panel><Panel title="Password" description="Choose a unique password of at least 12 characters."><ActionForm submit="Update password" onSave={async (data, form) => { await api("/auth/password", { method: "PUT", body: { password: data.get("password") } }); form.reset(); }}><PasswordField label="New password" /><PasswordField label="Confirm new password" name="confirm_password" /></ActionForm></Panel></div>;
}
