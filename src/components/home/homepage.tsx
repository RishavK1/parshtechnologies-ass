"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { categories, money, previewPrice, products } from "./catalogue";
import type { CategoryKey, Product } from "./catalogue";
import { BrandMark, Icon } from "./icons";
import { ProductArt } from "./product-art";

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
        <a className="text-button nav-signin" href="/login">Sign in</a>
        <a className="button button-primary nav-cta" href="/catalogue">Explore products<Icon name="arrow" /></a>
        <button ref={menuButton} className="icon-button mobile-menu-toggle" type="button" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} aria-controls="mobile-navigation" onClick={() => setOpen(!open)}><Icon name={open ? "close" : "menu"} /></button>
      </div>
      {open && <nav id="mobile-navigation" className="mobile-nav" aria-label="Mobile navigation">
        <a href="/login">Sign in<Icon name="chevron" /></a>
        <a href="/signup">Create an account<Icon name="chevron" /></a>
        {navigation.map(item => <a key={item.href} href={item.href} onClick={() => setOpen(false)}>{item.label}<Icon name="chevron" /></a>)}
      </nav>}
    </div>
  </header>;
}

function PricingPreview({ onDetails }: { onDetails: (product: Product) => void }) {
  const [selected, setSelected] = useState<CategoryKey>("packaging");
  const [quantity, setQuantity] = useState(500);
  const product = products.find(item => item.category === selected)!;
  const unitPrice = previewPrice(product.basePrice, quantity);

  return <div className="sourcing-preview" id="pricing-preview">
    <div className="preview-toolbar">
      <span className="preview-title"><Icon name="box" /> A little more clarity. Before you order.</span>
      <span className="preview-demo">Interactive pricing preview</span>
    </div>
    <div className="preview-body">
      <div className={`preview-product tone-${selected}`}>
        <div className="preview-switcher" role="group" aria-label="Preview product category">
          {categories.slice(0, 3).map(category => <button type="button" key={category.key} aria-pressed={selected === category.key} onClick={() => setSelected(category.key)}>{category.short}</button>)}
        </div>
        <div className="preview-art" key={selected}><ProductArt kind={selected} /></div>
        <div className="preview-product-caption">
          <div><span className="text-caption">From the demo catalogue</span><h2>{product.name}</h2></div>
          <button type="button" className="icon-button round-button" aria-label={`View ${product.name.toLowerCase()}`} onClick={() => onDetails(product)}><Icon name="arrow" /></button>
        </div>
      </div>
      <div className="pricing-panel">
        <div className="pricing-panel-title"><span>More quantity. Better value.</span><Icon name="layers" /></div>
        <div className="pricing-tiers" role="group" aria-label="Choose preview quantity">
          {[100, 500, 1000].map(value => <button type="button" key={value} aria-pressed={quantity === value} onClick={() => setQuantity(value)}>
            <span>{value.toLocaleString("en-IN")} {product.unit === "piece" ? "pcs" : "kg"}</span>
            <strong>{money(previewPrice(product.basePrice, value))}</strong>
            <span>per {product.unit}</span>
          </button>)}
        </div>
        <div className="quantity-row"><label htmlFor="preview-quantity">Your quantity</label><div className="quantity-control">
          <button type="button" aria-label="Decrease preview quantity" disabled={quantity <= 100} onClick={() => setQuantity(Math.max(100, quantity - 10))}><Icon name="minus" /></button>
          <input id="preview-quantity" type="number" min="100" max="10000" step="10" value={quantity} onChange={event => {
            const value = event.target.valueAsNumber;
            if (Number.isFinite(value)) setQuantity(Math.max(100, Math.min(10000, Math.round(value / 10) * 10)));
          }} />
          <button type="button" aria-label="Increase preview quantity" disabled={quantity >= 10000} onClick={() => setQuantity(Math.min(10000, quantity + 10))}><Icon name="plus" /></button>
        </div></div>
        <div className="preview-total" aria-live="polite" aria-atomic="true"><div><span>Product subtotal</span><small>Before tax and delivery</small></div><strong key={`${selected}-${quantity}`}>{money(unitPrice * quantity)}</strong></div>
        <div className="preview-bottom"><span><Icon name="check" /> No order placed</span><button className="text-button" type="button" onClick={() => onDetails(product)}>View details<Icon name="chevron" /></button></div>
      </div>
    </div>
  </div>;
}

function Hero({ onDetails }: { onDetails: (product: Product) => void }) {
  return <section className="hero container" aria-labelledby="hero-heading">
    <div className="hero-copy">
      <h1 id="hero-heading">The right supply.<br />A better way to buy.</h1>
      <p>From everyday essentials to your next big order.<br className="desktop-break" /> Find products, compare prices and connect with suppliers.</p>
      <div className="hero-actions">
        <a className="button button-primary" href="#products">Explore products<Icon name="arrow" /></a>
        <a className="button button-secondary" href="#how-it-works"><Icon name="play" />See how it works</a>
      </div>
    </div>
    <PricingPreview onDetails={onDetails} />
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

function ProductCard({ product, onDetails }: { product: Product; onDetails: (product: Product) => void }) {
  return <article className="product-card">
    <button className={`product-image tone-${product.category}`} onClick={() => onDetails(product)} type="button" aria-label={`View details for ${product.name}`}>
      <ProductArt kind={product.category} /><span className="product-quick-view">Quick view<Icon name="plus" /></span>
    </button>
    <div className="product-card-body">
      <span className="text-caption">{categories.find(item => item.key === product.category)?.name}</span>
      <h3><button type="button" onClick={() => onDetails(product)}>{product.name}</button></h3>
      <div className="product-card-price"><span>From <strong>{money(previewPrice(product.basePrice, 1000))}</strong><span className="text-caption"> / {product.unit}</span></span><span className="text-caption">MOQ 100</span></div>
      <p className="product-supplier">{product.supplier}</p>
    </div>
  </article>;
}

function Catalogue({ category, onCategory, supplier, onSupplier, onDetails }: {
  category: CategoryKey | "all"; onCategory: (category: CategoryKey | "all") => void;
  supplier: string; onSupplier: (supplier: string) => void; onDetails: (product: Product) => void;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(false);
  const filtered = products.filter(product => (category === "all" || product.category === category) &&
    (!supplier || product.supplier === supplier) && `${product.name} ${product.supplier} ${categories.find(item => item.key === product.category)?.name}`.toLowerCase().includes(search.toLowerCase()));
  const visible = expanded || category !== "all" || search || supplier ? filtered : filtered.slice(0, 4);
  function submit(event: FormEvent) { event.preventDefault(); setSearch(query.trim()); setExpanded(true); }

  return <section className="catalogue-section section" id="products" aria-labelledby="products-heading">
    <div className="container">
      <div className="section-heading"><div><h2 id="products-heading">Small parts. Big possibilities.</h2><p>A closer look at what your next order could be.</p></div><form className="catalogue-search" role="search" onSubmit={submit}>
        <label className="sr-only" htmlFor="product-search">Search the demonstration catalogue</label>
        <Icon name="search" /><input id="product-search" type="search" placeholder="Find a product…" value={query} onChange={event => { setQuery(event.target.value); if (!event.target.value) setSearch(""); }} />
        <button type="submit" className="icon-button" aria-label="Search products"><Icon name="arrow" /></button>
      </form></div>
      <div className="catalogue-filters" role="group" aria-label="Filter products by category">
        <button type="button" aria-pressed={category === "all"} onClick={() => { onCategory("all"); onSupplier(""); setExpanded(false); }}>All products</button>
        {categories.map(item => <button key={item.key} type="button" aria-pressed={category === item.key} onClick={() => { onCategory(item.key); setExpanded(true); }}>{item.short}</button>)}
      </div>
      {supplier && <div className="active-filter">Products from {supplier}<button type="button" className="text-button" onClick={() => onSupplier("")}>Clear supplier<Icon name="close" /></button></div>}
      <div className="catalogue-result-status sr-only" role="status">{filtered.length} matching products{search ? ` for ${search}` : ""}</div>
      {visible.length > 0 ? <div className="product-grid">{visible.map(product => <ProductCard key={product.id} product={product} onDetails={onDetails} />)}</div> :
        <div className="catalogue-empty"><Icon name="search" /><h3>No products found</h3><p>Try a different product name or clear the filters.</p><button className="button button-secondary" type="button" onClick={() => { setSearch(""); setQuery(""); onCategory("all"); onSupplier(""); }}>Clear filters</button></div>}
      <div className="catalogue-footnote"><span>Demo catalogue. Prices shown at 1,000 units, before tax and delivery.</span>{!expanded && category === "all" && !search && !supplier && <button type="button" className="text-button" onClick={() => setExpanded(true)}>Explore all products<Icon name="arrow" /></button>}</div>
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

function Suppliers({ onSelect }: { onSelect: (supplier: string) => void }) {
  return <section className="suppliers-section section container" id="suppliers" aria-labelledby="suppliers-heading">
    <div className="section-heading"><h2 id="suppliers-heading">Good business.<br />Real conversations.</h2><p>Get to know the people behind the products.<br className="desktop-break" /> Start with our demonstration supplier profiles.</p></div>
    <div className="supplier-grid">
      {[
        { name: "Parsh Industrial Supply", initials: "pi", description: "Packaging, workwear and components for the way your business works.", categories: "Industrial supplies, packaging and more" },
        { name: "Atlas Wholesale Co.", initials: "aw", description: "Everyday business essentials, from your first box to your next bulk order.", categories: "Food ingredients, hospitality and more" },
      ].map(supplier => <article className="supplier-card" key={supplier.name}><div className="supplier-card-top"><div className="supplier-monogram" aria-hidden="true">{supplier.initials}</div><span className="supplier-demo-label">Demo supplier</span></div><h3>{supplier.name}</h3><p>{supplier.description}</p><div className="supplier-card-bottom"><span>{supplier.categories}</span><a className="text-button" href="#products" onClick={() => onSelect(supplier.name)}>View products<Icon name="arrow" /></a></div></article>)}
    </div>
    <div className="closing-line"><div><h3>Your next order starts here.</h3><p>Find the supplies for whatever comes next.</p></div><a href="#products" className="button button-primary">Explore products<Icon name="arrow" /></a></div>
  </section>;
}

function Footer() {
  return <footer className="site-footer"><div className="container"><div className="footer-main"><div className="footer-brand"><Brand /><p>A better way to buy<br />for the business you’re building.</p></div><div className="footer-link-group"><h2>Explore</h2><a href="#categories">Categories</a><a href="#products">Products</a><a href="#suppliers">Suppliers</a></div><div className="footer-link-group"><h2>Buying with PT Market</h2><a href="#how-it-works">How it works</a><a href="#pricing-preview">Try quantity pricing</a><a href="#top">Back to top<Icon name="arrow" /></a></div></div><div className="footer-bottom"><span>© 2026 PT Market</span><span>Assignment demonstration. No real payments on this page.</span><span>Made for business.</span></div></div></footer>;
}

function ProductDetails({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (product && !dialog.current?.open) dialog.current?.showModal();
    if (!product && dialog.current?.open) dialog.current?.close();
  }, [product]);
  return <dialog className="product-dialog" ref={dialog} aria-labelledby="product-dialog-title" onClose={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}>
    {product && <><button className="icon-button dialog-close" type="button" aria-label="Close product details" onClick={onClose}><Icon name="close" /></button>
      <div className={`dialog-art tone-${product.category}`}><ProductArt kind={product.category} /><span>Illustrative product artwork</span></div>
      <div className="dialog-content"><span className="text-caption">{categories.find(item => item.key === product.category)?.name}</span><h2 id="product-dialog-title">{product.name}</h2><p>{product.description}</p><p className="dialog-supplier">Supplied by {product.supplier}</p>
        <table className="detail-tiers"><caption>Indicative quantity pricing, before tax and delivery</caption><thead><tr><th scope="col">Quantity</th><th scope="col">Price per {product.unit}</th></tr></thead><tbody>{[100, 500, 1000].map(quantity => <tr key={quantity}><td>{quantity.toLocaleString("en-IN")}+</td><td>{money(previewPrice(product.basePrice, quantity))}</td></tr>)}</tbody></table>
        <p className="detail-note">Minimum order 100 {product.unit === "kg" ? "kg" : "pieces"}. Order in multiples of 10. This is a catalogue preview; ordering and account screens are not part of this page.</p>
        <button className="button button-secondary" type="button" onClick={onClose}>Back to browsing<Icon name="arrow" /></button>
      </div>
    </>}
  </dialog>;
}

export function Homepage() {
  const [category, setCategory] = useState<CategoryKey | "all">("all");
  const [supplier, setSupplier] = useState("");
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <div id="top" />
    <Header />
    <main id="main">
      <Hero onDetails={setSelectedProduct} />
      <Categories onSelect={value => { setCategory(value); setSupplier(""); }} />
      <Catalogue category={category} onCategory={setCategory} supplier={supplier} onSupplier={setSupplier} onDetails={setSelectedProduct} />
      <BuyingGuide />
      <Suppliers onSelect={value => { setSupplier(value); setCategory("all"); }} />
    </main>
    <Footer />
    <ProductDetails product={selectedProduct} onClose={() => setSelectedProduct(null)} />
  </>;
}
