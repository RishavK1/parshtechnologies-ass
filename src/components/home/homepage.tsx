"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { artwork, categories, categoryId, exampleConfiguration, money, previewInput, productPath, productsPath } from "./catalogue";
import type { Category, CategoryKey, Detail, Price, Product, Supplier } from "./catalogue";
import { HomeReadStatus, useHomeRead, useSessionProfile } from "./live";
import { api, message } from "../workspace/api";
import type { Page } from "../workspace/api";
import { BrandMark, Icon } from "./icons";
import { ProductArt } from "./product-art";
import { WorkspaceLink } from "../workspace/navigation";

const navigation = [
  { label: "Categories", href: "#categories" },
  { label: "Products", href: "#products" },
  { label: "How it works", href: "#how-it-works" },
  { label: "Suppliers", href: "#suppliers" },
];

function Brand() {
  return <a className="brand" href="#top" aria-label="PT Market home"><BrandMark /><span>PT Market<span className="brand-period">.</span></span></a>;
}

function Header() {
  const [open, setOpen] = useState(false);
  const session = useSessionProfile();
  function accountAction(mobile = false) {
    const className = mobile ? undefined : "text-button nav-signin";
    if (session.state === "loading") return <span className={className} role="status" aria-label="Checking session">Checking session…</span>;
    if (session.state === "error") return <button type="button" className={className ?? "text-button"} onClick={() => void session.refresh()} aria-label="Session unavailable. Retry session check">Retry session</button>;
    if (session.state === "authenticated") return <WorkspaceLink className={className} href="/workspaces">{mobile ? "Your workspace" : "Dashboard"}{mobile && <Icon name="chevron" />}</WorkspaceLink>;
    return <WorkspaceLink className={className} href="/login">Sign in{mobile && <Icon name="chevron" />}</WorkspaceLink>;
  }
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); menuButton.current?.focus(); }
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);

  return <header className="site-header">
    <div className="nav-shell container">
      <Brand />
      <nav className="desktop-nav" aria-label="Main navigation">
        {navigation.map(item => <a key={item.href} href={item.href}>{item.label}</a>)}
      </nav>
      <div className="nav-actions">
        {accountAction()}
        <WorkspaceLink className="button button-primary nav-cta" href="/catalogue">Explore products<Icon name="arrow" /></WorkspaceLink>
        <button ref={menuButton} className="icon-button mobile-menu-toggle" type="button" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} aria-controls="mobile-navigation" onClick={() => setOpen(!open)}><Icon name={open ? "close" : "menu"} /></button>
      </div>
      {open && <nav id="mobile-navigation" className="mobile-nav" aria-label="Mobile navigation">
        {accountAction(true)}
        {session.state === "guest" && <WorkspaceLink href="/signup">Create an account<Icon name="chevron" /></WorkspaceLink>}
        {navigation.map(item => <a key={item.href} href={item.href} onClick={() => setOpen(false)}>{item.label}<Icon name="chevron" /></a>)}
      </nav>}
    </div>
  </header>;
}

function PricingPreview({ onDetails, liveCategories, categoriesLoading }: { onDetails: (product: Product) => void; liveCategories: Category[]; categoriesLoading: boolean }) {
  const [selected, setSelected] = useState<CategoryKey>("packaging");
  const id = categoryId(liveCategories, selected);
  const read = useHomeRead<Page<Product>>(id ? productsPath(id, "", "", 1) : null);
  const product = read.data?.items[0];

  return <div className="sourcing-preview" id="pricing-preview">
    <div className="preview-toolbar">
      <span className="preview-title"><Icon name="box" /> A little more clarity. Before you order.</span>
      <span className="preview-demo">Current pricing preview</span>
    </div>
    <div className="preview-body">
      <div className={`preview-product tone-${selected}`}>
        <div className="preview-switcher" role="group" aria-label="Preview product category">
          {categories.slice(0, 3).map(category => <button type="button" key={category.key} disabled={!categoryId(liveCategories, category.key)} aria-pressed={selected === category.key} onClick={() => setSelected(category.key)}>{category.short}</button>)}
        </div>
        <div className="preview-art" key={selected}><ProductArt kind={selected} /></div>
        <div className="preview-product-caption">
          <div><span className="text-caption">Illustrative artwork</span><h2>{product?.name ?? "Explore current products"}</h2></div>
          {product && <button type="button" className="icon-button round-button" aria-label={`View ${product.name.toLowerCase()}`} onClick={() => onDetails(product)}><Icon name="arrow" /></button>}
        </div>
      </div>
      {product ? <LivePricing key={product.id} product={product} /> : <div className="pricing-panel"><HomeReadStatus read={{ ...read, loading: categoriesLoading || read.loading }} empty={id ? "No published products in this category." : "Current categories are unavailable."} /><a className="text-button" href="/catalogue">Browse catalogue<Icon name="arrow" /></a></div>}
    </div>
  </div>;
}

function LivePricing({ product }: { product: Product }) {
  const read = useHomeRead<Detail>(`/products/${encodeURIComponent(product.id)}`);
  return <div className="pricing-panel"><HomeReadStatus read={read} />{read.data && <PriceCalculator key={read.data.id} product={read.data} />}</div>;
}

function PriceCalculator({ product }: { product: Detail }) {
  const [quantity, setQuantity] = useState(product.rules.moq);
  const [revision, setRevision] = useState(0);
  const configuration = exampleConfiguration(product);
  const fingerprint = JSON.stringify([previewInput(product, quantity, configuration ?? {}), revision]);
  const [result, setResult] = useState<{ fingerprint: string; price?: Price; error?: string } | null>(null);
  const valid = configuration !== null && Number.isFinite(Number(quantity)) && Number(quantity) > 0;
  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    // Only this selected product is calculated. Rapid quantity edits are coalesced.
    const timer = setTimeout(() => {
      const [body] = JSON.parse(fingerprint);
      api<Price>("/pricing/preview", { method: "POST", body, signal: controller.signal }).then(price => {
        if (!controller.signal.aborted) setResult({ fingerprint, price });
      }).catch(error => {
        if (!controller.signal.aborted) setResult({ fingerprint, error: message(error) });
      });
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [fingerprint, valid]);
  const current = result?.fingerprint === fingerprint ? result : null;
  const pack = Number(product.rules.pack_size), minimum = Number(product.rules.moq);
  const firstQuantity = Math.ceil(minimum / pack) * pack;
  return <>
    <div className="pricing-panel-title"><span>More quantity. Better value.</span><Icon name="layers" /></div>
    <div className="pricing-tiers" role="group" aria-label="Listed quantity tiers. Options may change prices.">
      {product.tiers.slice(0, 3).map(tier => <button type="button" key={tier.min_quantity} aria-pressed={Number(quantity) === Number(tier.min_quantity)} onClick={() => setQuantity(String(Math.ceil(Math.max(Number(tier.min_quantity), minimum) / pack) * pack))}>
        <span>{Number(tier.min_quantity).toLocaleString("en-IN")}+ {product.unit}</span><strong>{money(tier.unit_price, product.currency)}</strong><span>listed / {product.unit}</span>
      </button>)}
    </div>
    <p className="text-caption">Listed tiers {product.tax_inclusive ? "include" : "exclude"} tax. Options may change prices.</p>
    <p className="text-caption">Example options: {configuration ? Object.entries(configuration).map(([key, value]) => `${product.schema.definitions[key].label}: ${value}`).join(", ") || "No options required" : "Choose a combination on the product page."}</p>
    <div className="quantity-row"><label htmlFor="preview-quantity">Your quantity ({product.unit})</label><div className="quantity-control">
      <button type="button" aria-label="Decrease preview quantity" disabled={!valid || Number(quantity) <= firstQuantity} onClick={() => setQuantity(String(Math.max(firstQuantity, Math.ceil(Number(quantity) / pack) * pack - pack)))}><Icon name="minus" /></button>
      <input id="preview-quantity" type="number" min={minimum} step={pack} value={quantity} onChange={event => setQuantity(event.target.value)} />
      <button type="button" aria-label="Increase preview quantity" disabled={!valid} onClick={() => setQuantity(String(Math.max(firstQuantity, Math.floor(Number(quantity) / pack) * pack + pack)))}><Icon name="plus" /></button>
    </div></div>
    <div className="preview-total" aria-live="polite" aria-atomic="true"><div><span>Product subtotal</span><small>Before tax and delivery</small></div><strong>{current?.price ? money(current.price.subtotal, current.price.currency) : valid && !current ? "Calculating…" : "Unavailable"}</strong></div>
    <div role="status">{current?.error && <p className="detail-note">{current.error} <button className="text-button" type="button" onClick={() => setRevision(value => value + 1)}>Retry price</button></p>}{!valid && <p className="detail-note">Choose a valid quantity and configuration on the product page.</p>}{current?.price?.in_stock === false && <p className="detail-note">Requested quantity is not currently available.</p>}</div>
    <div className="preview-bottom"><span><Icon name="check" /> Indicative. No stock reserved.</span><a className="text-button" href={productPath(product)}>Configure and order<Icon name="chevron" /></a></div>
  </>;
}

function Hero({ onDetails, liveCategories, categoriesLoading }: { onDetails: (product: Product) => void; liveCategories: Category[]; categoriesLoading: boolean }) {
  return <section className="hero container" aria-labelledby="hero-heading">
    <div className="hero-copy">
      <h1 id="hero-heading">The right supply.<br />A better way to buy.</h1>
      <p>From everyday essentials to your next big order.<br className="desktop-break" /> Find products, compare prices and connect with suppliers.</p>
      <div className="hero-actions">
        <a className="button button-primary" href="#products">Explore products<Icon name="arrow" /></a>
        <a className="button button-secondary" href="#how-it-works"><Icon name="play" />See how it works</a>
      </div>
    </div>
    <PricingPreview onDetails={onDetails} liveCategories={liveCategories} categoriesLoading={categoriesLoading} />
    <div className="hero-benefits">
      <span><Icon name="layers" />Pricing that scales with your order</span>
      <span><Icon name="message" />Direct supplier conversations</span>
      <span><Icon name="document" />Your paperwork, in one place</span>
    </div>
  </section>;
}

function Categories({ onSelect }: { onSelect: (category: CategoryKey) => void }) {
  return <section className="categories-section section container" id="categories" aria-labelledby="categories-heading">
    <div className="section-heading"><h2 id="categories-heading">What does your<br />business need next?</h2><p>Six categories. The essentials and the<br className="desktop-break" /> specialist supplies to keep you moving.</p></div>
    <div className="category-grid">
      {categories.map(category => <a key={category.key} className="category-item" href="#products" onClick={() => onSelect(category.key)}>
        <div className={`category-image tone-${category.key}`}><ProductArt kind={category.key} /></div>
        <span>{category.name}<Icon name="chevron" /></span>
      </a>)}
    </div>
  </section>;
}

function ProductCard({ product, onDetails, liveCategories }: { product: Product; onDetails: (product: Product) => void; liveCategories: Category[] }) {
  const kind = artwork(product, liveCategories);
  return <article className="product-card">
    <button className={`product-image tone-${kind}`} onClick={() => onDetails(product)} type="button" aria-label={`View details for ${product.name}. Illustrative artwork.`}>
      <ProductArt kind={kind} /><span className="product-quick-view">Quick view<Icon name="plus" /></span>
    </button>
    <div className="product-card-body">
      <span className="text-caption">{liveCategories.find(item => item.id === product.category_id)?.name}</span>
      <h3><button type="button" onClick={() => onDetails(product)}>{product.name}</button></h3>
      <div className="product-card-price"><a className="text-button" href={productPath(product)}>Configure for price</a><span className="text-caption">{product.moq ? `MOQ ${Number(product.moq)} ${product.unit}` : "See minimum order"}</span></div>
      <p className="product-supplier"><a className="text-button" href={`/suppliers/${encodeURIComponent(product.supplier_id)}`}>View supplier</a></p>
    </div>
  </article>;
}

function Catalogue({ category, onCategory, onDetails, liveCategories, categoriesLoading }: {
  category: CategoryKey | "all"; onCategory: (category: CategoryKey | "all") => void;
  onDetails: (product: Product) => void; liveCategories: Category[]; categoriesLoading: boolean;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const id = categoryId(liveCategories, category);
  const ready = liveCategories.length > 0 && (category === "all" || !!id);
  const read = useHomeRead<Page<Product>>(ready ? productsPath(id, search) : null);
  const visible = read.data?.items ?? [];
  const destination = new URLSearchParams();
  if (id) destination.set("category_id", id);
  if (search) destination.set("q", search);
  function submit(event: FormEvent) { event.preventDefault(); setSearch(query.trim()); }

  return <section className="catalogue-section section" id="products" aria-labelledby="products-heading">
    <div className="container">
      <div className="section-heading"><div><h2 id="products-heading">Small parts. Big possibilities.</h2><p>A closer look at what your next order could be.</p></div><form className="catalogue-search" role="search" onSubmit={submit}>
        <label className="sr-only" htmlFor="product-search">Search published products</label>
        <Icon name="search" /><input id="product-search" type="search" maxLength={100} placeholder="Find a product…" value={query} onChange={event => { setQuery(event.target.value); if (!event.target.value) setSearch(""); }} />
        <button type="submit" className="icon-button" aria-label="Search products"><Icon name="arrow" /></button>
      </form></div>
      <div className="catalogue-filters" role="group" aria-label="Filter products by category">
        <button type="button" aria-pressed={category === "all"} onClick={() => onCategory("all")}>All products</button>
        {categories.map(item => <button key={item.key} type="button" disabled={!categoryId(liveCategories, item.key)} aria-pressed={category === item.key} onClick={() => onCategory(item.key)}>{item.short}</button>)}
      </div>
      <HomeReadStatus read={{ ...read, loading: categoriesLoading || read.loading }} empty={!ready ? "Current categories are unavailable. Browse the catalogue or retry categories." : undefined} />
      {read.data && <div className="catalogue-result-status sr-only" role="status">{read.data.total} matching products{search ? ` for ${search}` : ""}</div>}
      {visible.length > 0 ? <div className="product-grid">{visible.map(product => <ProductCard key={product.id} product={product} onDetails={onDetails} liveCategories={liveCategories} />)}</div> :
        read.data && <div className="catalogue-empty"><Icon name="search" /><h3>No products found</h3><p>Try a different name or category. Signed-in supplier access can be limited to your own products. Use a buyer workspace to source from other suppliers.</p><a className="text-button" href="/workspaces">Choose buyer workspace</a><button className="button button-secondary" type="button" onClick={() => { setSearch(""); setQuery(""); onCategory("all"); }}>Clear filters</button></div>}
      <div className="catalogue-footnote"><span>Published catalogue. Illustrative artwork. Configure for current quantity pricing.</span><a className="text-button" href={`/catalogue${destination.size ? `?${destination}` : ""}`}>Explore all products<Icon name="arrow" /></a></div>
    </div>
  </section>;
}

function BuyingGuide() {
  const [mode, setMode] = useState<"direct" | "quote">("direct");
  const direct = mode === "direct";
  const steps = direct ? [
    ["Make it yours", "Choose your specifications and the quantity you need."],
    ["Review your terms", "See product pricing, tax and delivery before you accept."],
    ["Keep everything together", "Follow your order and find your documents in one place."],
  ] : [
    ["Tell the supplier what you need", "Share your quantity, specifications and delivery requirements."],
    ["Find the right agreement", "Discuss the details and review the latest supplier offer."],
    ["Accept, then order", "Confirm the agreed terms before moving to checkout."],
  ];
  return <section className="buying-section section container" id="how-it-works" aria-labelledby="buying-heading">
    <div className="buying-layout">
      <div className="buying-copy"><h2 id="buying-heading">Clear terms.<br />From the first click.</h2><p>Buy at the listed price or start a conversation.<br className="desktop-break" /> You decide what works for your business.</p>
        <div className="segmented-control" role="group" aria-label="Choose buying walkthrough">
          <button type="button" aria-pressed={direct} onClick={() => setMode("direct")}>Buy directly</button>
          <button type="button" aria-pressed={!direct} onClick={() => setMode("quote")}>Request a quote</button>
        </div>
        <ol className="buying-steps" key={mode}>{steps.map(([title, body], index) => <li key={title}><span className="step-number">{index + 1}</span><div><h3>{title}</h3><p>{body}</p></div></li>)}</ol>
      </div>
      <div className="workflow-preview">
        <div className="workflow-header"><BrandMark /><span>{direct ? "An order with no loose ends." : "A conversation that becomes an order."}</span><span className="text-caption">Example</span></div>
        <div className="workflow-content" key={mode}>
          {direct ? <>
            <div className="workflow-order-item"><div className="workflow-thumbnail tone-packaging"><ProductArt kind="packaging" /></div><div><strong>Corrugated Shipping Boxes</strong><span>Small size, kraft material</span><small>Parsh Industrial Supply</small></div></div>
            <div className="workflow-line"><span>Quantity</span><strong>500 pieces</strong></div>
            <div className="workflow-line"><span>Unit price</span><strong>₹16.56</strong></div>
            <div className="workflow-line workflow-subtotal"><span>Product subtotal</span><strong>₹8,280.00</strong></div>
            <p className="workflow-disclaimer">Tax and delivery are confirmed at checkout.</p>
            <div className="workflow-confirmation"><Icon name="document" /><div><strong>The details stay with your order</strong><span>Accepted terms, invoices and order updates.</span></div></div>
          </> : <>
            <div className="message-example"><span>Buyer</span><p>We need 500 kraft shipping boxes. Can you share an offer for the small size?</p></div>
            <div className="message-example supplier-message"><span>Supplier</span><p>We can prepare an offer with the specifications, quantity and delivery terms for you to review.</p></div>
            <div className="offer-example"><Icon name="document" /><div><strong>Supplier offer</strong><span>Specifications, price and delivery terms</span></div><Icon name="chevron" /></div>
            <p className="workflow-disclaimer">Illustrative conversation. No message is sent.</p>
          </>}
        </div>
        <div className="workflow-footer"><Icon name="shield" /><span>You review the terms before you commit.</span></div>
      </div>
    </div>
  </section>;
}

function Suppliers({ category, liveCategories, categoriesLoading }: { category: CategoryKey | "all"; liveCategories: Category[]; categoriesLoading: boolean }) {
  const id = categoryId(liveCategories, category);
  const read = useHomeRead<Page<Supplier>>(liveCategories.length && (category === "all" || id) ? `/suppliers?page=1&limit=2${id ? `&category_id=${encodeURIComponent(id)}` : ""}` : null);
  return <section className="suppliers-section section container" id="suppliers" aria-labelledby="suppliers-heading">
    <div className="section-heading"><h2 id="suppliers-heading">Good business.<br />Real conversations.</h2><p>Get to know the people behind the products.<br className="desktop-break" /> {id ? `Suppliers in ${liveCategories.find(item => item.id === id)?.name}.` : "Explore published supplier profiles."}</p></div>
    <HomeReadStatus read={{ ...read, loading: categoriesLoading || read.loading }} empty={read.data && !read.data.items.length ? "No published suppliers in this category. Try another category." : !liveCategories.length ? "Supplier categories are unavailable." : undefined} />
    <div className="supplier-grid">
      {(read.data?.items ?? []).map(supplier => <article className="supplier-card" key={supplier.company_id}><div className="supplier-card-top"><div className="supplier-monogram" aria-hidden="true">{supplier.public_name.split(/\s+/).slice(0, 2).map(word => word[0]).join("").toLowerCase()}</div><span className="supplier-demo-label">Catalogue supplier</span></div><h3>{supplier.public_name}</h3><p>{supplier.description}</p><div className="supplier-card-bottom"><span>{supplier.category_ids.map(value => liveCategories.find(item => item.id === value)?.name).filter(Boolean).join(", ")}</span><a className="text-button" href={`/suppliers/${encodeURIComponent(supplier.company_id)}`}>View products<Icon name="arrow" /></a></div></article>)}
    </div>
    <div className="closing-line"><div><h3>Your next order starts here.</h3><p>Find the supplies for whatever comes next.</p></div><a href="#products" className="button button-primary">Explore products<Icon name="arrow" /></a></div>
  </section>;
}

function Footer() {
  return <footer className="site-footer"><div className="container"><div className="footer-main"><div className="footer-brand"><Brand /><p>A better way to buy<br />for the business you’re building.</p></div><div className="footer-link-group"><h2>Explore</h2><a href="#categories">Categories</a><a href="#products">Products</a><a href="#suppliers">Suppliers</a></div><div className="footer-link-group"><h2>Buying with PT Market</h2><a href="#how-it-works">How it works</a><a href="#pricing-preview">Try quantity pricing</a><a href="#top">Back to top<Icon name="arrow" /></a></div></div><div className="footer-bottom"><span>© 2026 PT Market</span><span>Assignment demonstration. No real payments on this page.</span><span>Made for business.</span></div></div></footer>;
}

function ProductDetails({ product, onClose, liveCategories }: { product: Product | null; onClose: () => void; liveCategories: Category[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const read = useHomeRead<Detail>(product ? `/products/${encodeURIComponent(product.id)}` : null);
  useEffect(() => {
    if (product && !dialog.current?.open) dialog.current?.showModal();
    if (!product && dialog.current?.open) dialog.current?.close();
  }, [product]);
  return <dialog className="product-dialog" ref={dialog} aria-labelledby="product-dialog-title" onClose={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}>
    {product && <><button className="icon-button dialog-close" type="button" aria-label="Close product details" onClick={onClose}><Icon name="close" /></button>
      <div className={`dialog-art tone-${artwork(product, liveCategories)}`}><ProductArt kind={artwork(product, liveCategories)} /><span>Illustrative product artwork</span></div>
      <div className="dialog-content"><span className="text-caption">{liveCategories.find(item => item.id === product.category_id)?.name}</span><h2 id="product-dialog-title">{product.name}</h2><p>{product.description}</p><p className="dialog-supplier"><a className="text-button" href={`/suppliers/${encodeURIComponent(product.supplier_id)}`}>View supplier</a></p>
        <HomeReadStatus read={read} />
        {read.data && <><table className="detail-tiers"><caption>Listed quantity pricing, {read.data.tax_inclusive ? "including" : "excluding"} tax. Options may change prices.</caption><thead><tr><th scope="col">Quantity</th><th scope="col">Price per {product.unit}</th></tr></thead><tbody>{read.data.tiers.map(tier => <tr key={tier.min_quantity}><td>{Number(tier.min_quantity).toLocaleString("en-IN")}+</td><td>{money(tier.unit_price, read.data!.currency)}</td></tr>)}</tbody></table>
        <p className="detail-note">Minimum order {Number(read.data.rules.moq)} {product.unit}. Order in multiples of {Number(read.data.rules.pack_size)}. Configure your options and review server-calculated pricing before ordering. Delivery is confirmed in the supplier quotation.</p></>}
        <div className="product-dialog-actions"><a className="button button-primary" href={productPath(product)}>Configure and order<Icon name="arrow" /></a>
        <button className="button button-secondary" type="button" onClick={onClose}>Back to browsing<Icon name="arrow" /></button></div>
      </div>
    </>}
  </dialog>;
}

export function Homepage() {
  const [category, setCategory] = useState<CategoryKey | "all">("all");
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const categoryRead = useHomeRead<Category[]>("/categories");
  const liveCategories = categoryRead.data ?? [];
  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <div id="top" />
    <Header />
    <main id="main">
      <Hero onDetails={setSelectedProduct} liveCategories={liveCategories} categoriesLoading={categoryRead.loading} />
      <Categories onSelect={setCategory} />
      <div className="container"><HomeReadStatus read={categoryRead} /></div>
      <Catalogue category={category} onCategory={setCategory} onDetails={setSelectedProduct} liveCategories={liveCategories} categoriesLoading={categoryRead.loading} />
      <BuyingGuide />
      <Suppliers category={category} liveCategories={liveCategories} categoriesLoading={categoryRead.loading} />
    </main>
    <Footer />
    <ProductDetails product={selectedProduct} onClose={() => setSelectedProduct(null)} liveCategories={liveCategories} />
  </>;
}
