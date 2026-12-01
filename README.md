# PT Market

PT Market is a custom B2B wholesale marketplace with company verification, configurable catalogues, negotiated and direct purchasing, test-mode funding, fulfilment, private documents, imports and platform operations.

**Categories:** Packaging; Apparel & Uniforms; Electronic Components; Food Ingredients; Industrial Supplies; Office & Hospitality.

- **Live application:** https://pt-market-assignment.vercel.app
- **Source:** https://github.com/RishavK1/parshtechnologies-ass
- **Payment boundary:** Razorpay **Test Mode only**. Do not use live cards, live gateway credentials or real bank transfers.
- **Validation:** **339 tests passed**, none failed/skipped. This includes fixtures/simulated failures, not 339 real-provider end-to-end journeys.

## 1. Start here

For evaluation, use the live application and the walkthrough in section 3. Public catalogue browsing does not require an account. Private workflows require a verified email, business membership and the appropriate business verification/approval.

For development, choose one of these modes:

| Mode | Database/authentication | Appropriate use |
|---|---|---|
| Local API development | Local PostgreSQL, seeded opaque bearer tokens | Backend development, isolated regression tests, deterministic payment adapter |
| Local UI with hosted services | Hosted Supabase Auth/PostgreSQL/private Storage, local Next.js server | Real login, email callback, browser session and UI work |
| Hosted application | Next.js on Vercel, Supabase services, Razorpay Test Mode, optional SMTP | Shared assessment demonstration |

The local seed does **not** create email/password accounts. The browser login screen uses hosted authentication; a local API token is not a password or a browser login shortcut.

## 2. Roles and supported journeys

| Role | Journey and boundaries |
|---|---|
| Guest | Browse six equal-weight category areas, published products, verified suppliers and configuration/quantity price previews. Sign in before saving or buying. |
| Buyer member | Browse, maintain personal company cart/shared lists, use quick order/CSV, prepare RFQs, discuss offers and inspect orders. |
| Buyer owner / designated approver | Approved-business purchasing: accept exact terms/create/fund checkout. Owners manage settings, addresses, membership, approvers and evidence. Members aren't automatically approvers. |
| Supplier member | Read scoped RFQs/orders and supplier settlement records where permitted. Catalogue/settings/report actions generally require the owner. |
| Supplier owner | Maintain public profile, category associations, product drafts/options/tiers/files, stock and delivery charges; publish only after supplier approval; issue immutable RFQ counter-offers; manage shipment and fulfilment; review own reports/exports. |
| Platform administrator | Review verification/status, category rules/commissions, funding/reconciliation, disputes/demo settlements, job recovery and audit/reports. Operator-provisioned, never signup metadata. |
| Scheduled worker | Run bounded durable job processing through a separate server-only worker secret. This is not an interactive account role. |

A person may belong to several businesses. Workspace selection changes scope, not membership. Server checks/RLS revalidate active identity, company and membership independently of navigation.

## 3. Quick evaluator walkthrough

Validated buyer, supplier and administrator evaluation logins are supplied privately. Alternatively, register your own controlled test inbox and complete the required business setup. No account credentials or personal addresses are published here.

1. **Discover:** browse `/catalogue` and `/suppliers`; configure a product and compare quantity tiers, MOQ, pack, tax and stock.
2. **Register:** confirm email, create a business at `/workspaces/new`, submit test verification evidence as owner, and review it as admin.
3. **Source:** save products/suppliers, build a cart, and preview quick-order rows including an invalid one.
4. **Buy directly:** revalidate cart → create separate supplier quotations → review/accept as approved buyer approver → choose address → checkout.
5. **Negotiate:** create/submit a future-deadline RFQ; issue supplier offer, request revision, then accept only the latest unexpired version.
6. **Fund:** use Razorpay test checkout or evidenced demo bank/credit confirmation. A bank reference alone isn't payment; zero-payment confirmation requires zero total.
7. **Fulfil:** inspect order/PDF readiness; wait for generation. Pack, add tracking, ship, then deliver.
8. **Operate:** inspect disputes/reconciliation/jobs; verify an open dispute blocks demo settlement. Settlement records aren't payouts.
9. **Import/report:** validate a small CSV, inspect errors, explicitly apply its hash; check per-unit metrics and bounded exports.
10. **Reject invalid access:** test non-approver purchasing, unrelated records, changed idempotent input and signed-out private access.

Use separate browser profiles for simultaneous independent accounts, or sign out before changing identities. A single browser cookie represents the current browser session, not independent per-tab users.

## 4. Technology and architecture

- **Next.js 16.4.6**, App Router, Node.js runtime; **React 19.3.1** and TypeScript.
- PostgreSQL through **`pg`**, explicit SQL, transactions, constraints, locks and row-level security. No ORM or browser-direct database mutation layer.
- **Supabase Auth** for hosted identities, verified email and session validation; private Supabase Storage for uploads and PDFs.
- Zod request/configuration validation; fixed-point decimal arithmetic for quantities/prices and INR payment amounts.
- Razorpay Test Mode adapter; separate local deterministic payment adapter for non-production development.
- `pdf-lib`/fontkit with bundled fonts, CSV parsing/stringifying and Nodemailer SMTP support.
- **Plain token-based CSS**, shared React controls and responsive layouts. **Tailwind CSS is not used.** There is no Tailwind setup or Tailwind build command.

```text
src/app/
  page.tsx                       Public home
  (auth)/[screen]/                Explicit authentication screen allowlist
  auth/callback/                 Confirmation and recovery landing screen
  catalogue/[[...segments]]/      Public catalogue list/detail
  suppliers/[[...segments]]/      Public supplier list/detail
  workspaces/[[...segments]]/     Persistent role-scoped workspace shell
  api/v1/[...path]/               Versioned backend adapter
  api/browser/[...path]/          Allowlisted cookie-to-bearer browser gateway
  marketplace.css                Marketplace styles
src/components/
  admin/                         Platform management
  catalogue/                     Product browsing and public-marketplace.tsx
  home/                          Public landing components
  imports/                       CSV upload, validation and apply
  operations/                    Jobs, notifications, reconciliation and recovery
  orders/                        Order, fulfilment, funding and disputes
  reports/                       Metrics and exports
  supplier/                      Product, inventory, profile and delivery tools
  trade/                         RFQs, quotations and checkout
  workspace/                     Session, navigation, settings and shared UI
    dashboard.tsx                Role-specific overview
    commerce-router.tsx          Catalogue, trade and order screen routing
    management-router.tsx        Management, imports and operations screen routing
src/server/
  app.ts                         Authoritative registered route composition
  accounts/ catalogue/ pricing/ files/
  buying/ rfqs/ checkout/ payments/ orders/
  documents/ imports/ jobs/ reports/
  browser/ supabase/              Session gateway and hosted service adapters
  commerce/ shared/ http/         Shared rules, validation, money and request boundary
supabase/migrations/              Ordered application database migrations
supabase/hosted/                  Separate hosted bootstrap, identity, runtime and scheduler SQL
scripts/                         Local server, migrations, seeds, worker and test setup
tests/                           Local regressions and explicitly opted-in hosted integration
assets/fonts/                    PDF font assets
assets/certificates/              Bundled Supabase certificate authority
```

The request path is browser → same-origin browser gateway → registered versioned handler → restricted PostgreSQL role. Hosted provider secrets stay on the server. Provider webhook and worker requests use their own direct versioned endpoints, not the browser gateway.

## 5. Prerequisites

- Node.js **22.18.0 or newer**, with native TypeScript execution supported by the pinned codebase, and npm.
- Local PostgreSQL plus `psql` for local database setup; Python 3 only if using the optional local provisioning helper.
- For hosted-mode work: an authorised Supabase project and Vercel account/project, test-mode Razorpay configuration if testing gateway payments, and a controlled inbox/SMTP configuration for actual email checks.
- Use the committed lockfile and pinned dependencies.

On a fresh checkout:

```sh
npm ci --ignore-scripts
```

## 6. Local PostgreSQL and API setup

### Fresh isolated local setup

With local `psql` operator access to create roles/databases, the helper provisions an isolated database, restricted role and private environment:

```sh
python3 scripts/setup-local.py
npm run db:migrate
npm run db:seed
npm run dev:api
```

- Existing `.env.local`, `pt_market_dev` or `pt_market_app` causes refusal; inspect rather than overwrite.
- Manual alternative: copy `.env.example`, create that database/restricted login before migration 001, set the distinct owner URL, and change `AUTH_MODE` to `local`.
- Runtime must not own schemas or have superuser, role/database creation, replication or `BYPASSRLS` privileges.
- Migrations use `MIGRATION_DATABASE_URL`, advisory locking, per-file transactions and checksums in `public.pt_market_migrations`. Add migrations; don't edit applied files.
- Local seed creates six categories/demo fixtures, private `.local/demo-access.json`, token mapping and payment/worker secrets. Use its token as a bearer; never publish generated access files.
- Restart after environment changes. The local-only API binds **127.0.0.1:3001**, serving `/api/v1/*` without UI/browser gateway.

Read-only smoke checks:

```sh
curl http://127.0.0.1:3001/api/v1/health
curl http://127.0.0.1:3001/api/v1/ready
curl http://127.0.0.1:3001/api/v1/categories
```

### Local Next.js

```sh
npm run dev -- --port 3000
```

Next.js reads `.env.local` and serves its own API; the separate API harness is optional. Explicit port 3000 avoids collision with API port 3001. Local tokens do not enable browser password login; use hosted services for the signed-in UI.

## 7. Hosted bootstrap and local UI against hosted services

### A new Supabase project is not provisioned by `db:migrate` alone

The runner enumerates **only `supabase/migrations/*.sql`**. Hosted SQL is separate, with independent numbering. On a fresh authorised project:

1. Apply hosted `000_server_role.sql` **before application migration 001**; it creates/validates a restricted NOLOGIN role.
2. Apply application `001`–`016` in order as owner. The runner loads `.env.local`; deliberately configure the target or use operator tooling. There is no `db:migrate:hosted`.
3. Apply hosted `014_identity_storage.sql`, `015_category_seed.sql`, `016_session_validation.sql`, `017_delivery_runtime.sql`, then `018_scheduler.sql`. Identity/storage originally requires application 001–013; hosted 014 is not application 014.
4. Separately enable runtime role LOGIN with your own secret, preserving restrictions and pooler-qualified username if required. Owner credentials never become runtime credentials.
5. Configure Auth email confirmation, Site URL, exact allowed callbacks and `AUTH_REDIRECT_URL=/auth/callback` on the appropriate origin.
6. Install the Auth profile trigger before creating users; reconcile pre-existing users separately. An operator provisions the first admin against a real profile.
7. Keep application schemas unexposed to the browser Data API and both named Storage buckets private/distinct. Renaming environment values doesn't create buckets.
8. Configure worker endpoint/Vault secret and enable scheduling; bootstrap alone leaves it unconfigured/disabled.

Inspect existing state first: these creation scripts, especially the category seed, are **not rerunnable installers/upserts**.

### Run the full browser UI locally with hosted services

Create a private `.env.supabase.local` using the hosted values in section 8:

```sh
npm run dev:hosted -- --port 3000
```

This explicitly loads hosted variables; Next.js may fill missing values from other environment files. Avoid conflicting targets.

For a production build served locally:

```sh
npm run build
npm run start:hosted -- --port 3000
```

`build` does not explicitly load `.env.supabase.local`; supply build variables separately. Hosting uses configured server environment, not uploaded developer `.env` files.

### Optional hosted catalogue fixture

`db:seed:hosted` requires a privately prepared `.local/hosted-access.json`, matching project, fixture accounts and company IDs. It creates demo catalogue/verification data through authenticated actors. It is owner-operated fixture tooling, **not reproducible fresh-project bootstrap** or real business due diligence.

## 8. Environment reference

Never commit populated environment files, access-token maps, account fixtures, owner URLs, SMTP passwords or provider secrets. Placeholders below are descriptive, not usable credentials.

| Variable | Local / hosted requirement | Meaning and constraints |
|---|---|---|
| `DATABASE_URL` | Always required | Restricted runtime PostgreSQL URL; only `sslmode` query option, remote hosted `sslmode=verify-full`. |
| `MIGRATION_DATABASE_URL` | Migrations/seeds/test setup | Separate owner URL, never runtime identity; URL-encode password characters. |
| `APP_ENV` | Default `development` | `development`, `test`, `production`; hosted integration expects production. |
| `AUTH_MODE` | Default `disabled` | `local` opaque tokens, `supabase` hosted services, or disabled identity; local prohibited in production. |
| `LOCAL_AUTH_TOKENS` | Local only; default `{}` | Private JSON token-to-profile-UUID map; token ≥32 characters; seed-generated. |
| `FILE_STORAGE_PATH` | Local; `.local/uploads` | Relative to process directory; hosted uses private Storage instead. |
| `NEXT_TELEMETRY_DISABLED` | Optional | `1` disables telemetry; scripts already set it. |
| `PORT` | Optional | API/worker default 3001; set UI `--port` separately to avoid collision. |
| `LOCAL_PAYMENT_SECRET` | Non-production only | Random private local-adapter signing secret; not a production fallback. |
| `JOBS_WORKER_SECRET` | Worker required | Independent secret ≥32 characters; match request header and deployed Vault value. |
| `SUPABASE_URL` | Hosted required | Root HTTPS `<project-ref>.supabase.co` origin, no credentials/query/fragment/path. |
| `SUPABASE_PUBLISHABLE_KEY` | Hosted required | `sb_publishable_` key; used server-side here. |
| `SUPABASE_SECRET_KEY` | Hosted; server-only | Separate `sb_secret_` key for privileged provider/storage operations. |
| `SUPABASE_FILES_BUCKET` | Hosted; `pt-market-files` | Existing private bucket; 1–63 lowercase alphanumeric/hyphen characters. |
| `SUPABASE_DOCUMENTS_BUCKET` | Hosted; `pt-market-documents` | Existing private PDF bucket, distinct from upload bucket. |
| `AUTH_REDIRECT_URL` | Before sending auth emails | Allowed same-origin `/auth/callback`; HTTPS except non-production loopback HTTP. |
| `RAZORPAY_KEY_ID` | Gateway required | `rzp_test_…` only; activates validation of both secrets; public test ID may reach checkout. |
| `RAZORPAY_KEY_SECRET` | With key ID; server-only | Test API/callback secret ≥12 characters. |
| `RAZORPAY_WEBHOOK_SECRET` | With key ID; server-only | Independent matching webhook secret ≥32 characters. |
| `SMTP_USER` | Optional | Dedicated Gmail sender; current adapter requires `@gmail.com`. |
| `SMTP_PASSWORD` | With sender; server-only | 16-letter Gmail app password without spaces, not primary password. |
| `SESSION_ENCRYPTION_KEY` | Browser sessions; server-only | Independent 32 random bytes, base64url (43 characters); stable across instances. Rotation invalidates old sessions. |
| `NODE_ENV` | Framework-managed | Build/start use production; local adapter restrictions check this alongside `APP_ENV`. |
| `VERCEL` | Hosting-managed | Enables deployment limits and trusted Vercel forwarded-address handling. |

Never expose secrets through `NEXT_PUBLIC_*`. Bucket-name changes do not create/migrate buckets; operator credentials are not runtime configuration.

## 9. Published scripts and test workflow

Available npm scripts:

| Command | Purpose / environment |
|---|---|
| `npm run dev` | Loopback Next.js development, webpack; Next.js loads standard environment files. |
| `npm run build` | Production Next.js build, webpack; deployment/build environment must already be correct. |
| `npm start` | Next.js production server; standard environment loading. |
| `npm run dev:api` | Local-only standalone API server, explicitly reads `.env.local`. |
| `npm run dev:hosted` | Local Next.js development with `.env.supabase.local` explicitly loaded. |
| `npm run start:hosted` | Loopback Next.js production server with `.env.supabase.local`; requires a prior build. |
| `npm run db:migrate` | Applies application migrations using owner URL from `.env.local`; excludes hosted bootstrap directory. |
| `npm run db:seed` | Local-only fixtures and private local access map; mutates development database and local environment file. |
| `npm run db:seed:hosted` | Explicitly prepared hosted catalogue fixture, reads hosted environment/private actor file; remote writes. |
| `npm run typecheck` | TypeScript checking without emitting JavaScript. |
| `npm run db:test:setup` | One-time isolated local test database clone and private `.env.test.local`. |
| `npm test` | Serial `tests/*.test.ts` using `.env.local` then `.env.test.local`. |
| `npm run test:hosted` | Opt-in real hosted Auth/tenant/storage/document integration; mutates remote fixture state. |
| `npm run test:hosted:http` | Opt-in HTTP integration against a locally spawned production Next.js server using real hosted services; requires an existing build and prepared private actor fixture. |
| `npm run jobs:run` | One local worker HTTP batch against loopback API using `.env.local`; not a recurring daemon. |

After migrating and seeding the isolated development database, stop connections to it before cloning:

```sh
npm run db:test:setup
npm run typecheck
npm test
```

Setup clones loopback `pt_market_dev` to `pt_market_test`, refusing an existing test database/environment. Close source connections first. Check both URLs and `APP_ENV=test`: inherited shell variables can override env-file values.

Regression coverage includes validation, fixed-point pricing/tax, tenant/role isolation, negotiation/approval, stock/payment races, lifecycle, documents, imports/jobs and UI contracts. Hosted suites require prepared private fixtures and explicit remote-write opt-in.

## 10. Complete user-facing page map

Paths below are relative to the application origin. `{companyId}` is a business UUID in the user's memberships; other IDs identify authorised records. Workspace pages require an active signed-in user; business workspaces additionally require an active business membership, while administration requires an admin grant. Missing records show an unavailable/error state; empty lists offer setup guidance. Nested records open from their parent lists.

### Public, authentication and workspace entry

| Route | Access | Purpose, reviewer action and expected result |
|---|---|---|
| `/` | Public | Open category/catalogue/supplier links → public discovery. |
| `/catalogue` | Public | Search/filter and open products → published, available results or no matches. |
| `/catalogue/{productId}` | Public visibility | Configure options/quantity → tier/MOQ/pack/tax/stock preview; saving/buying requires sign-in. |
| `/suppliers` | Public | Filter by category, open supplier → verified supplier results. |
| `/suppliers/{supplierId}` | Public visibility | Inspect profile/open products → current live supplier catalogue. |
| `/login` | Guest | Submit private test credentials → workspace/safe return destination; invalid credentials show error. |
| `/signup` | Guest | Register controlled inbox, password ≥12 characters → confirmation-email guidance. |
| `/verify-email` | Public | Resend confirmation → generic acknowledgement and cooldown. |
| `/forgot-password` | Public | Request recovery → generic email instruction without account disclosure. |
| `/reset-password` | Valid recovery/session | Set/confirm password → success; missing context cannot reset an account. |
| `/auth/callback` | Valid email link | Follow latest link → confirmation/reset flow; expired links offer recovery guidance. Tokens leave visible history. |
| `/workspaces` | Signed in | Choose available membership/admin workspace; new accounts can register a business. |
| `/workspaces/new` | Signed in | Choose type/name, register → owner membership and verification page; type becomes immutable. |
| `/workspaces/account` | Signed in | Edit name/change password → refreshed profile/success; profile ID remains read-only. |

The dynamic auth page explicitly allows only `login`, `signup`, `verify-email`, `forgot-password` and `reset-password`; arbitrary top-level names are not authentication pages.

### Shared business settings

Both business types: use **Overview** or **Business settings** in the sidebar.

| Route | Access | Purpose, reviewer action and expected result |
|---|---|---|
| `/workspaces/{companyId}` | Member; supplier metrics may require owner | Inspect verification/activity/readiness and follow authorised record links. |
| `/workspaces/{companyId}/overview` | Same as base | Open alias → same role-scoped dashboard. |
| `/workspaces/{companyId}/business` | Member read; owner write | Edit name/tax preference → refreshed details; type immutable, member controls disabled. |
| `/workspaces/{companyId}/addresses` | Member read; owner write | Add/edit/archive test address → active list updates; historical order addresses remain frozen. |
| `/workspaces/{companyId}/team` | Member read; owner write | Add existing profile, change role/approver/remove → live membership updates; last owner protected. |
| `/workspaces/{companyId}/verification` | Member read; owner submit | Upload/confirm evidence, submit → pending review; inspect later decision/reason. |

### Buyer workspace

Use **Sourcing**, **Purchasing**, and the RFQ/order sidebar entries. Disputes open from orders. “Approver” below means an approved buyer's owner or designated approver.

| Route | Access | Purpose, reviewer action and expected result |
|---|---|---|
| `/workspaces/{companyId}/catalogue` | Buyer member | Search/filter/open → buyer-context catalogue and tax display. |
| `/workspaces/{companyId}/catalogue/{productId}` | Buyer member | Configure, preview, add to cart/start RFQ → validated product line. |
| `/workspaces/{companyId}/suppliers` | Buyer member | Filter/open/save supplier → eligible directory and scoped shortlist. |
| `/workspaces/{companyId}/suppliers/{supplierId}` | Buyer member | Inspect/save supplier, open products → current showcase. |
| `/workspaces/{companyId}/saved-lists` | Buyer member | Create/rename/delete → company-shared shortlist updates. |
| `/workspaces/{companyId}/saved-lists/{listId}` | Authorised buyer member | Open/remove saved items → refreshed list content. |
| `/workspaces/{companyId}/cart` | Buyer member | Edit/remove/revalidate → per-line availability/pricing; empty cart links to browsing. |
| `/workspaces/{companyId}/quick-order` | Buyer member | Paste valid/invalid rows, preview, select/apply → errors or validated cart additions. |
| `/workspaces/{companyId}/rfqs` | Buyer member | Open request/New request → scoped draft/submitted history. |
| `/workspaces/{companyId}/rfqs/new` | Member; verified buyer to submit | Enter supplier/items/specs/future deadline/attachments → draft; explicitly submit when eligible. |
| `/workspaces/{companyId}/rfqs/{rfqId}` | Member; approver accepts | Edit draft, discuss/request revision, inspect/accept latest offer → immutable history; stale/expired acceptance rejected. |
| `/workspaces/{companyId}/quotations` | Member read; approver create | Revalidate cart/create → separate frozen quotation per supplier; invalid/empty cart blocks. |
| `/workspaces/{companyId}/quotations/new` | Same as quotations | Open creation/history alias → same quotation screen. |
| `/workspaces/{companyId}/quotations/{quotationId}` | Member read; approver accept | Review frozen terms/expiry, accept → acceptance/continue link; expired terms blocked. |
| `/workspaces/{companyId}/checkouts` | Buyer member | Open saved checkout → scoped state/history. |
| `/workspaces/{companyId}/checkouts/new` | Buyer member | Open without acceptance → instructions to accept terms first. |
| `/workspaces/{companyId}/checkouts/new/{acceptanceId}` | Approver | Select address/create/resume → frozen checkout/hold; invalid address/terms/stock blocks. |
| `/workspaces/{companyId}/checkouts/{checkoutId}` | Member read; approver funds/cancels | Inspect state/request proforma/test funding → authoritative checkout status; reference alone isn't payment. |
| `/workspaces/{companyId}/orders` | Buyer member | Filter status/category/date/archive or secondary supplier filter → scoped paginated orders. |
| `/workspaces/{companyId}/orders/{orderId}` | Member; cancellation approval gates | Inspect timeline/documents/disputes; preview/select reorder → new cart draft. Cancellation only before packing. |
| `/workspaces/{companyId}/disputes` | Buyer member | Follow order-selection guidance → order dispute controls. |
| `/workspaces/{companyId}/disputes/{disputeId}` | Buyer participant | Read/reply → appended discussion; only admin resolves. |
| `/workspaces/{companyId}/imports` | Buyer member | Inspect history/open/create → company import status. |
| `/workspaces/{companyId}/imports/new` | Buyer member | Download template/upload/validate → row preview/errors, no cart mutation yet. |
| `/workspaces/{companyId}/imports/{importId}` | Company read; uploader mutates | Review hash/apply/cancel → atomic valid cart additions; stale/closed/wrong-uploader work blocked. |

### Supplier workspace

Use **Catalogue**, **Business settings**, **Business reporting**, and the RFQ/order sidebar entries.

| Route | Access | Purpose, reviewer action and expected result |
|---|---|---|
| `/workspaces/{companyId}/products` | Supplier owner | Filter/open/create → own draft/published/archived products. |
| `/workspaces/{companyId}/products/new` | Supplier owner | Enter current schema/options/SKU/tax/tracking → saved draft. |
| `/workspaces/{companyId}/products/{productId}` | Owner; approved supplier publishes | Edit options/tiers/files, publish/archive → validated state; edits may return to draft. This is the editor. |
| `/workspaces/{companyId}/inventory` | Supplier owner | Select tracked product → own inventory detail. |
| `/workspaces/{companyId}/inventory/{productId}` | Supplier owner | Inspect reserved/balance, adjust with reason → audited movement; cannot undercut reservations. |
| `/workspaces/{companyId}/supplier-profile` | Supplier owner | Edit name/description/categories → refreshed profile; public only when approved/active. |
| `/workspaces/{companyId}/delivery` | Supplier owner | Save fee/tax → new quotations use disclosed charges; existing snapshots unchanged. |
| `/workspaces/{companyId}/rfqs` | Supplier member | Open submitted request → scoped inbox; buyer drafts remain private. |
| `/workspaces/{companyId}/rfqs/{rfqId}` | Supplier participant | Read specs/attachments/history, reply/open composer → negotiation; accepted/closed actions gated. |
| `/workspaces/{companyId}/rfqs/{rfqId}/offer` | Approved supplier owner | Propose valid requested lines/prices/delivery → new immutable offer version. |
| `/workspaces/{companyId}/orders` | Supplier member | Filter status/category/date/archive or secondary buyer filter → own paginated orders. |
| `/workspaces/{companyId}/orders/{orderId}` | Member read; approved owner fulfils | Inspect documents, add tracking, advance packed/shipped/delivered → one-step timeline; tracking precedes shipping. |
| `/workspaces/{companyId}/disputes` | Supplier member | Follow order guidance → relevant dispute controls. |
| `/workspaces/{companyId}/disputes/{disputeId}` | Supplier participant | Read/reply → appended discussion; admin resolves. |
| `/workspaces/{companyId}/imports` | Member history; owner changes | Inspect/open/create → scoped catalogue/tier import history. |
| `/workspaces/{companyId}/imports/new` | Supplier owner | Choose catalogue/tier template, upload/validate → row previews/errors. |
| `/workspaces/{companyId}/imports/{importId}` | Company read; owner/uploader mutates | Review hash/apply/cancel → atomic validated draft/tier changes; stale/invalid work blocked. |
| `/workspaces/{companyId}/settlements` | Supplier member | Inspect payable/demo records → own ledger; no actual payout. |
| `/workspaces/{companyId}/reports` | Supplier owner | Filter dates/inspect per-unit metrics/export → scoped, bounded CSV; narrow oversized requests. |

Shared settings/overview also apply. Supplier `/rfqs/new` displays buyer-only guidance.

### Platform administration

All rows require **Admin**. Use **Reviews & funding**, **Platform settings**, **Operations**, or the Overview/Orders entries. Test status changes only on disposable accounts/businesses.

| Route | Access | Purpose, reviewer action and expected result |
|---|---|---|
| `/workspaces/admin` | Admin | Inspect queue counts/readiness, follow links → operational overview. |
| `/workspaces/admin/overview` | Admin | Open alias → same dashboard. |
| `/workspaces/admin/verifications` | Admin | Filter/page/open → submitted evidence queue. |
| `/workspaces/admin/verifications/{verificationId}` | Admin | Download evidence, decide with note → audited status; already-reviewed submissions blocked. |
| `/workspaces/admin/orders` | Admin | Filter business/date/category/status → matching platform orders. |
| `/workspaces/admin/orders/{orderId}` | Admin | Inspect terms/documents/disputes, fulfil/cancel when eligible → lifecycle-controlled timeline. |
| `/workspaces/admin/funding` | Admin | Inspect/open checkout → redacted funding evidence. |
| `/workspaces/admin/funding/{checkoutId}` | Admin | Review full total/reference, confirm demo bank/credit with evidence → order or explicit conflict. |
| `/workspaces/admin/disputes` | Admin | Filter state/order/company, open → paginated platform cases. |
| `/workspaces/admin/disputes/{disputeId}` | Admin | Read/reply/resolve with reason → auditable resolution. |
| `/workspaces/admin/reconciliation` | Admin | Inspect discrepancies → evidence-backed manual resolution controls or empty queue. |
| `/workspaces/admin/reconciliation/{caseId}` | Admin | Review selected case/resolve with evidence → updated case; no automatic refund. |
| `/workspaces/admin/settlements` | Admin | Check delivery/disputes/payment readiness, confirm demo → ledger update; unresolved holds block. |
| `/workspaces/admin/users` | Admin | Filter/suspend/reactivate test user with confirmation → refreshed status/access consequences. |
| `/workspaces/admin/businesses` | Admin | Filter/page/open → company oversight records. |
| `/workspaces/admin/businesses/{companyId}` | Admin | Inspect/suspend/reactivate test business → refreshed status and immediate gates. |
| `/workspaces/admin/categories` | Admin | Open Manage/New → active and archived categories. |
| `/workspaces/admin/categories/new` | Admin | Enter name/slug/options/rules → category with initial schema, or validation errors. |
| `/workspaces/admin/categories/{categoryId}` | Admin | Edit/archive/reactivate → discovery availability changes; history retained. |
| `/workspaces/admin/categories/{categoryId}/details` | Admin | Open alias → same details editor. |
| `/workspaces/admin/categories/{categoryId}/schemas` | Admin | Inspect history, confirm new definitions → immutable version; existing product schema retained. |
| `/workspaces/admin/categories/{categoryId}/rules` | Admin | Edit MOQ/pack/lead/compliance → replacement; conflicting published products must first be corrected/archived. |
| `/workspaces/admin/commissions` | Admin | Inspect effective scopes/close eligible rule → history retained. |
| `/workspaces/admin/commissions/new` | Admin | Create scoped/date-bounded rule → new non-overlapping schedule or rejection. |
| `/workspaces/admin/operations` | Admin | Expand default Jobs tab → durable state/failure details. |
| `/workspaces/admin/operations/jobs` | Admin | Inspect context/retry corrected failed job → pending; running/completed jobs gated. |
| `/workspaces/admin/operations/events` | Admin | Inspect failed metadata/retry after correction → redispatch pending; payload redacted. |
| `/workspaces/admin/operations/notifications` | Admin | Filter/inspect recipient audit/retry eligible failure → recorded/accepted/uncertain semantics; uncertain resend blocked. |
| `/workspaces/admin/documents` | Admin | Select order → its document versions/recovery controls. |
| `/workspaces/admin/documents/{orderId}` | Admin | Download/retry failed/request latest correction → ready bytes or pending version; stage gates apply. |
| `/workspaces/admin/reports` | Admin | Filter dates/supplier, inspect unit metrics/export → bounded order/settlement CSV. |
| `/workspaces/admin/audit` | Admin | Filter/page recorded actions → audit history or no matches. |

Address/team edits and operational details use in-page controls; product editing uses the product-ID route. Unknown/unauthorised sections show an unavailable state.

## 11. API contract and request rules

### Bases, authentication and scope

- Backend: **`/api/v1`**; browser: **`/api/browser`** (section 12 allowlist).
- Direct clients use bearer identity. Hosted checks include provider verification, issuer/audience/expiry, confirmed email and live session; local tokens require non-production local mode.
- Lists commonly select `?company_id=…`; creation bodies use explicit party IDs. Catalogue/pricing optionally uses **`buyer_company_id`**. Detail access derives from stored parties.
- Inventory access labels describe roles; handlers, live status, lifecycle and RLS additionally apply. Filters don't grant membership.

### Headers and bodies

| Header / property | Rule |
|---|---|
| `Content-Type: application/json` | UTF-8, normally ≤256 KiB; strict schemas reject extra fields. |
| `Authorization` | Direct bearer; gateway derives bearer from its server session. |
| `Origin` | Unsafe versioned methods reject differing origin; non-browser clients may omit. Gateway requires exact origin. |
| `X-PT-Browser: 1` | Required with same-origin gateway mutations. |
| `Idempotency-Key` | Command operations: 8–100 letters/digits/underscore/hyphen; same operation/input only. |
| `X-Worker-Secret` | Independent server-only worker authentication. |
| `X-Razorpay-Signature` | Signature over exact raw webhook bytes. |
| `X-Razorpay-Event-Id` | 8–150 letters/digits/underscore/hyphen; conflicting replay rejected. |
| Upload `Content-Type` | Intent MIME type with binary bytes, not JSON/multipart. |

Command keys cover quotation/offer creation and acceptance, checkout creation, admin bank/credit confirmation, dispute opening and document revisions. Stock uses body **`request_key`**; payments/events, imports and transitions have separate replay/state rules.

### Pagination, numbers, filters and versions

- Pagination inside `data`: `{ "items": [], "total": 0, "page": 1, "limit": 20 }`; page 1–10000, limit 1–100. Some reads return bounded arrays instead.
- Repeated query keys yield `DUPLICATE_QUERY`; filters are handler-specific.
- Quantity/price **decimal strings** support four fractional places; paise inputs two. Basis points: integer 0–10000. Currency INR; units `piece`, `kg`, `g`, `litre`, `metre`, `pack`, `box`.
- Immutable product schemas/current publishing rules apply; settings/files changes may return products to draft.
- Accept exact current unexpired offer ID. Quotation/offer lifetime is at most seven days, offers additionally bounded by RFQ deadline.
- Checkout uses acceptance ID and frozen address/terms; hold ≤30 minutes and within terms expiry.
- Apply imports with returned `validation_hash`, reorder with `preview_hash`/selected lines; both revalidate.
- Document correction needs latest issued version, eligible stage and reason; creates a version without changing commercial terms.

### Responses, errors and rate limits

Normal JSON success:

```json
{ "data": { "status": "ok" }, "requestId": "server-generated-request-id" }
```

Normal backend error:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Check the supplied fields.",
    "details": [{ "field": "quantity", "message": "Use a positive decimal string." }]
  },
  "requestId": "server-generated-request-id"
}
```

Messages are illustrative. Downloads return bytes/CSV; browser special responses and some document errors omit request ID. Writes normally return 200.

| Status | Typical meaning / examples |
|---|---|
| 400 | Malformed JSON/path, repeated query keys, provider authentication rejection. |
| 401 | Missing/invalid/ended session or worker authentication. |
| 403 | Wrong role, suspended account/company, required verification/approver missing, origin rejection. |
| 404 | Unknown endpoint or inaccessible record; deliberate non-disclosure of other tenants is normal. |
| 405 | Unsupported registered method; backend adds `Allow` where a path matched another method. |
| 409 | Changed/stale terms, invalid lifecycle step, stock shortage, idempotency conflict, retry/state conflict or concurrency retry required. |
| 413 / 415 | Oversized body or wrong content type. |
| 422 | Invalid fields, database value constraints, invalid configuration/CSV or export bound reached. |
| 429 | Application/provider rate limiting; normal backend responses include `Retry-After: 60`. |
| 503 | Database/provider/session configuration unavailable, document bytes unavailable, or request timeout. |
| 500 | Safe generic internal error; private provider/database details are not echoed. |

Backend headers include `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and `X-Request-Id`. Process limits coexist with hosted database-backed one-minute limits (30 auth-public, 300 API) and provider limits.

## 12. Browser gateway: explicit allowlist and special routes

The gateway uses an opaque HttpOnly cookie, with access/refresh tokens encrypted server-side using AES-256-GCM. HTTPS cookies use the `__Host-pt-session` name, `Secure`, `Path=/` and `SameSite=Lax`; loopback HTTP uses `pt-session`. Server session lifetime is seven days. Refresh rotation is coordinated using a database row lock across instances.

**Business allowlist:** **163 of the 171 registered backend method/path pairs** are forwarded. The following eight registrations are excluded from normal forwarding:

- `POST /auth/signup`
- `POST /auth/login`
- `POST /auth/refresh`
- `POST /auth/verify`
- `POST /auth/password/reset`
- `POST /auth/resend`
- `POST /webhooks/razorpay`
- `POST /internal/jobs/run`

Only registered method/path pairs match; prefixes alone do not permit arbitrary URLs. `/health` and `/ready` are router special cases and are not browser-gateway endpoints.

Five of the excluded auth registrations are deliberately implemented through special browser handling:

| Actual gateway operation | Behaviour |
|---|---|
| `POST /api/browser/auth/signup` | Delegate signup and request verification, without exposing provider internals. |
| `POST /api/browser/auth/login` | Delegate login and establish the opaque browser session; do not return raw session tokens to application UI. |
| `POST /api/browser/auth/verify` | Verify supported email token and establish session if returned. |
| `POST /api/browser/auth/password/reset` | Delegate recovery email request. |
| `POST /api/browser/auth/resend` | Delegate signup-confirmation resend. |
| `POST /api/browser/session` | Validate supplied provider access/refresh token pair through `/me` and establish a new opaque session; used by supported callback handling, not impersonation. |

Together with the 163 business registrations, these are **169 distinct gateway method/path operations**. `POST /api/browser/auth/logout` is already included in the 163: it first revokes the local browser session and clears the cookie, then attempts provider sign-out without refreshing. It reports whether provider revocation succeeded. `/auth/password` is the allowlisted authenticated password-update operation.

There is **no browser refresh endpoint**. Server-side session handling invokes direct `/api/v1/auth/refresh` internally when needed. Webhooks and worker execution are never routed through the browser.

Anonymous gateway access is limited to:

- `GET /categories`, `GET /categories/:categoryId`
- `GET /products`, `GET /products/:productId`
- `GET /suppliers`, `GET /suppliers/:supplierId`
- `GET /files/:fileId/download` (actual file visibility is still checked)
- `POST /pricing/preview`
- The explicit session/auth-special operations above, with their own validation

Other allowlisted operations need a valid browser session and the backend's role/record checks. Public browsing may fall back to guest after an invalid session is cleared; private operations fail closed.

Gateway mutations require exact same-origin `Origin`, `X-PT-Browser: 1` and acceptable Fetch Metadata. All requests reject `Sec-Fetch-Site: cross-site`; mutation metadata `none` is also rejected. The gateway forwards only controlled request metadata, including idempotency keys; an arbitrary caller bearer/role header is not forwarded as authority. Auth-special JSON is bounded to 16 KiB, normal business JSON to 256 KiB, and gateway upload content to 4 MiB.

## 13. Complete backend API inventory

**173 method/path operations:** **171** registrations composed by `src/server/app.ts` across authentication, `identityCatalogueRoutes`, `commerceRoutes` and `operationsRoutes`, plus **2** router-level health operations. Counts refer to method/path pairs, not distinct URL templates.

Every path below is relative to **`/api/v1`**. Access text preserves source route labels; read section 11 for the additional handler/RLS/state checks and section 12 for browser availability.

### Health and readiness

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/health` | public | Process liveness; does not query the database. |
| GET | `/ready` | public | Query category/job tables and report configured authentication mode; not an all-provider readiness test. |

### Authentication

| Method | Path | Access | Summary |
|---|---|---|---|
| POST | `/auth/signup` | auth-public | Register and request email verification. |
| POST | `/auth/login` | auth-public | Sign in with verified email and password. |
| POST | `/auth/refresh` | auth-public | Rotate an authentication session. |
| POST | `/auth/verify` | auth-public | Verify signup or recovery email token. |
| POST | `/auth/password/reset` | auth-public | Request password recovery email. |
| POST | `/auth/resend` | auth-public | Resend signup verification email. |
| PUT | `/auth/password` | signed-in | Update password after sign-in or recovery. |
| POST | `/auth/logout` | signed-in | Revoke current authentication session. |

### Accounts, businesses, verification and oversight

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/me` | signed-in | Current profile and memberships. |
| PATCH | `/me` | signed-in | Update display name. |
| POST | `/companies` | signed-in | Register business. |
| GET | `/companies/:companyId` | company-member | Read business. |
| PATCH | `/companies/:companyId` | company-owner | Update business name/tax fields. |
| GET | `/companies/:companyId/members` | company-member | List members. |
| POST | `/companies/:companyId/members` | company-owner | Assign existing user membership. |
| PATCH | `/companies/:companyId/members/:memberId` | company-owner | Change member role. |
| DELETE | `/companies/:companyId/members/:memberId` | company-owner | Remove member. |
| GET | `/companies/:companyId/approvers` | company-member | List designated approvers. |
| POST | `/companies/:companyId/approvers` | company-owner | Assign designated approver. |
| DELETE | `/companies/:companyId/approvers/:assignmentId` | company-owner | Remove approver assignment. |
| GET | `/companies/:companyId/addresses` | company-member | List active addresses. |
| POST | `/companies/:companyId/addresses` | company-owner | Create address. |
| GET | `/companies/:companyId/addresses/:addressId` | company-member | Read address. |
| PATCH | `/companies/:companyId/addresses/:addressId` | company-owner | Update address. |
| DELETE | `/companies/:companyId/addresses/:addressId` | company-owner | Archive address. |
| GET | `/companies/:companyId/verifications` | company-member | Verification history. |
| POST | `/companies/:companyId/verifications` | company-owner | Submit evidence for review. |
| GET | `/admin/verifications` | admin | Verification queue. |
| GET | `/companies/:companyId/verifications/:verificationId` | company-member | Own evidence/review detail. |
| GET | `/admin/verifications/:verificationId` | admin | Review submitted evidence. |
| POST | `/admin/verifications/:verificationId/decision` | admin | Record verification decision. |
| GET | `/admin/users` | admin | User oversight. |
| PATCH | `/admin/users/:userId/status` | admin | Suspend/reactivate user. |
| GET | `/admin/companies` | admin | Business oversight. |
| PATCH | `/admin/companies/:companyId/status` | admin | Suspend/reactivate business. |
| GET | `/admin/audit-events` | admin | Audit log. |

### Catalogue and supplier product management

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/categories` | public | Equal-weight category hub data. |
| GET | `/categories/:categoryId` | public | Category schema and rules. |
| GET | `/admin/categories` | admin | Paginated directory including archived categories. |
| GET | `/admin/categories/:categoryId` | admin | Availability, immutable schema history and rules. |
| POST | `/admin/categories` | admin | Add category. |
| PATCH | `/admin/categories/:categoryId` | admin | Edit/archive category. |
| POST | `/admin/categories/:categoryId/schemas` | admin | Create immutable schema version. |
| PUT | `/admin/categories/:categoryId/rules` | admin | Replace category rules. |
| GET | `/products` | public/buyer; supplier-own | Search/filter published products. |
| GET | `/products/:productId` | public/buyer; supplier-own | Published configured product. |
| GET | `/suppliers` | public | Verified suppliers by category. |
| GET | `/suppliers/:supplierId` | public | Verified supplier showcase. |
| GET | `/supplier/profile` | supplier-owner | Read own supplier profile. |
| PATCH | `/supplier/profile` | supplier-owner | Update profile/category associations. |
| GET | `/supplier/products` | supplier-owner | List own drafts/published/archive. |
| POST | `/supplier/products` | supplier-owner | Create parameter-driven draft. |
| GET | `/supplier/products/:productId` | supplier-owner | Read own complete product. |
| PATCH | `/supplier/products/:productId` | supplier-owner | Edit configuration; published products return to draft. |
| POST | `/supplier/products/:productId/publish` | approved-supplier-owner | Validate and publish. |
| POST | `/supplier/products/:productId/archive` | supplier-owner | Archive with history retained. |
| GET | `/supplier/products/:productId/tiers` | supplier-owner | Read tier schedule. |
| PUT | `/supplier/products/:productId/tiers` | supplier-owner | Replace quantity-discount schedule. |
| GET | `/supplier/products/:productId/files` | supplier-owner | Read image/compliance associations. |
| PUT | `/supplier/products/:productId/files` | supplier-owner | Replace image/compliance associations. |
| GET | `/supplier/products/:productId/inventory` | supplier-owner | Tracked configuration stock balances. |
| POST | `/supplier/products/:productId/inventory-adjustments` | supplier-owner | Idempotent audited stock adjustment. |

### Pricing and commissions

| Method | Path | Access | Summary |
|---|---|---|---|
| POST | `/pricing/preview` | public/buyer; supplier-own | Live tier/MOQ/pack/tax calculation. |
| GET | `/admin/commission-rules` | admin | Effective-dated schedules. |
| POST | `/admin/commission-rules` | admin | Create non-overlapping rule. |
| PATCH | `/admin/commission-rules/:ruleId` | admin | Close rule; create another to change rate. |

### Files

| Method | Path | Access | Summary |
|---|---|---|---|
| POST | `/files/uploads` | company-owner | Create constrained private upload intent. |
| PUT | `/files/:fileId/content` | company-owner | Upload validated binary bytes. |
| POST | `/files/:fileId/confirm` | company-owner | Confirm validated stored bytes. |
| GET | `/files/:fileId/download` | owner/admin or explicitly public product asset | Authorised download; actual file/RFQ visibility also checked. |
| DELETE | `/files/:fileId` | company-owner | Soft-delete unreferenced file. |

### Saved lists, cart and quick order

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/saved-lists` | buyer-member | Company saved lists. |
| POST | `/saved-lists` | buyer-member | Create product/supplier shortlist. |
| GET | `/saved-lists/:listId` | buyer-member | Read shortlist/items. |
| PATCH | `/saved-lists/:listId` | buyer-member | Rename shortlist. |
| DELETE | `/saved-lists/:listId` | buyer-member | Remove shortlist. |
| POST | `/saved-lists/:listId/items` | buyer-member | Save product or supplier. |
| DELETE | `/saved-lists/:listId/items/:itemId` | buyer-member | Remove saved item. |
| GET | `/cart` | buyer-member | Current user's company cart. |
| POST | `/cart/items` | buyer-member | Add/replace configured quantity. |
| PATCH | `/cart/items/:itemId` | buyer-member | Update quantity/configuration. |
| DELETE | `/cart/items/:itemId` | buyer-member | Remove own item. |
| POST | `/cart/validate` | buyer-member | Revalidate without accepting prices. |
| POST | `/cart/quick-order/preview` | buyer-member | Parse pasted SKU quantities with row errors. |
| POST | `/cart/quick-order/apply` | buyer-member | Add selected valid lines after revalidation. |

### RFQs, negotiation and offers

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/rfqs` | buyer/supplier-member | Scoped RFQ inbox. |
| POST | `/rfqs` | buyer-member | Create draft/custom specification. |
| GET | `/rfqs/:rfqId` | buyer/supplier-member | Specifications, attachments and state. |
| PATCH | `/rfqs/:rfqId` | buyer-member | Edit unsubmitted draft. |
| POST | `/rfqs/:rfqId/submit` | verified-buyer-member | Submit to supplier. |
| POST | `/rfqs/:rfqId/close` | buyer/supplier-owner | Close unaccepted RFQ. |
| GET | `/rfqs/:rfqId/messages` | buyer/supplier-member | Threaded history. |
| POST | `/rfqs/:rfqId/messages` | buyer/supplier-member | Reply in thread. |
| POST | `/rfqs/:rfqId/change-requests` | buyer-member | Request revision before accepting. |
| GET | `/rfqs/:rfqId/offers` | buyer/supplier-member | Immutable version history. |
| POST | `/rfqs/:rfqId/offers` | approved-supplier-owner | Create next counter-offer version. |
| GET | `/offers/:offerId` | buyer/supplier-member | Exact offer version. |
| POST | `/offers/:offerId/accept` | verified-buyer-approver | Accept current exact offer/log approval. |

### Quotations, checkout and manual funding

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/admin/checkouts` | admin | Bounded funding queue without provider payloads. |
| GET | `/admin/checkouts/:checkoutId` | admin | Minimal manual-review funding evidence. |
| GET | `/supplier/terms` | supplier-owner | Read delivery charges. |
| PUT | `/supplier/terms` | supplier-owner | Configure disclosed delivery charges. |
| POST | `/direct-quotations` | verified-buyer-approver | Freeze separate supplier quotations. |
| GET | `/direct-quotations` | buyer/supplier-member | Frozen quotations for selected company. |
| GET | `/direct-quotations/:quotationId` | buyer/supplier-member | Frozen list-price terms. |
| POST | `/direct-quotations/:quotationId/accept` | verified-buyer-approver | Explicitly accept frozen terms. |
| GET | `/commercial-acceptances/:acceptanceId` | buyer/supplier-member | Recover accepted terms/existing checkout. |
| GET | `/checkouts` | buyer/supplier-member | Saved selected-company checkouts. |
| POST | `/checkouts` | verified-buyer-approver | Reserve stock for accepted exact terms. |
| GET | `/checkouts/:checkoutId` | buyer/supplier-member | State and lazy expiry. |
| POST | `/checkouts/:checkoutId/cancel` | verified-buyer-approver | Cancel unpaid checkout/release stock. |
| POST | `/checkouts/:checkoutId/bank-transfer` | verified-buyer-approver | Record unconfirmed reference. |
| POST | `/admin/checkouts/:checkoutId/confirm-bank-transfer` | admin | Confirm full demo transfer with evidence. |
| POST | `/admin/checkouts/:checkoutId/credit-approval` | admin | Approve full-value credit with evidence. |
| POST | `/checkouts/:checkoutId/confirm-no-payment` | verified-buyer-approver | Explicitly confirm zero-total order. |

### Payments and reconciliation

| Method | Path | Access | Summary |
|---|---|---|---|
| POST | `/checkouts/:checkoutId/payment` | verified-buyer-approver | Durably initiate one provider order per checkout. |
| POST | `/payments/verify` | verified-buyer-approver | Verify callback and server-side provider state. |
| POST | `/webhooks/razorpay` | provider-signature | Signed raw-body payment event boundary. |
| GET | `/admin/payment-reconciliations` | admin | Manual discrepancy queue. |
| POST | `/admin/payment-reconciliations/:caseId/resolve` | admin | Evidence-backed resolution, not an automatic refund. |

### Orders and fulfilment

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/orders` | buyer/supplier-member/admin | Searchable scoped order database. |
| GET | `/orders/:orderId` | buyer/supplier-member/admin | Timeline and readiness. |
| POST | `/orders/:orderId/transitions` | supplier-owner/admin | Advance validated fulfilment stage. |
| POST | `/orders/:orderId/shipments` | supplier-owner/admin | Create tracking before shipping. |
| PATCH | `/orders/:orderId/shipments/:shipmentId` | supplier-owner/admin | Correct tracking before shipment. |
| POST | `/orders/:orderId/cancel` | buyer-approver/admin | Cancel before packing; retain funding/refund history. |
| POST | `/orders/:orderId/archive` | buyer/supplier-member/admin | Retain completed order for audit/reordering. |
| POST | `/orders/:orderId/reorder/preview` | buyer-member | Compare original with current availability/price. |
| POST | `/orders/:orderId/reorder` | buyer-member | Add selected unchanged preview lines to fresh cart draft. |
| GET | `/buyer/dashboard` | buyer-member | Verification, order/RFQ state and saved lists. |

### Disputes and settlements

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/admin/disputes` | admin | Paginated platform dispute queue. |
| GET | `/orders/:orderId/disputes` | buyer/supplier-member/admin | Order dispute history. |
| POST | `/orders/:orderId/disputes` | buyer/supplier-member | Open dispute. |
| GET | `/disputes/:disputeId` | buyer/supplier-member/admin | Dispute and messages. |
| POST | `/disputes/:disputeId/messages` | buyer/supplier-member/admin | Add discussion. |
| POST | `/admin/disputes/:disputeId/resolve` | admin | Auditable resolution. |
| GET | `/supplier/settlements` | supplier-member | Own payable/demo settlement records. |
| GET | `/admin/settlements` | admin | Platform settlement ledger. |
| POST | `/admin/settlements/:settlementId/confirm-demo` | admin | Record demo settlement after delivery/dispute checks. |

### Documents

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/orders/:orderId/documents` | buyer/supplier-member/admin | Documents/generation status. |
| POST | `/orders/:orderId/documents` | buyer/supplier-member/admin | Request eligible generation. |
| POST | `/checkouts/:checkoutId/proforma` | buyer-member | Request accepted-checkout proforma. |
| GET | `/documents/:documentId/download` | buyer/supplier-member/admin | Reauthorised checksum-verified PDF. |
| POST | `/admin/documents/:documentId/retry` | admin | Retry failed document, retaining identity. |
| POST | `/admin/documents/:documentId/revisions` | admin | Explicit versioned correction. |

### CSV imports

| Method | Path | Access | Summary |
|---|---|---|---|
| POST | `/imports` | buyer-member/supplier-owner | Upload bounded CSV for preview/apply. |
| GET | `/imports` | company-member | Company import history. |
| GET | `/imports/:importId` | company-member | Validation/apply status. |
| GET | `/imports/:importId/rows` | company-member | Row-level results. |
| POST | `/imports/:importId/validate` | import-uploader | Validate without catalogue/cart mutation. |
| POST | `/imports/:importId/apply` | import-uploader | Apply reviewed/revalidated import atomically. |
| POST | `/imports/:importId/cancel` | import-uploader | Cancel uncommitted work. |
| GET | `/import-templates/:type` | signed-in | Column specification/template. |

### Jobs, events and notifications

| Method | Path | Access | Summary |
|---|---|---|---|
| POST | `/internal/jobs/run` | worker-secret | Run bounded authenticated worker batch. |
| GET | `/admin/jobs` | admin | Durable state/failure codes. |
| GET | `/admin/jobs/:jobId` | admin | Redacted detail/document context. |
| GET | `/admin/events/failed` | admin | Poisoned event diagnostics. |
| GET | `/admin/events/:eventId` | admin | Dispatch metadata, no private payload. |
| POST | `/admin/events/:eventId/retry` | admin | Retry failed dispatch after correction. |
| POST | `/admin/jobs/:jobId/retry` | admin | Explicitly retry exhausted job. |
| GET | `/admin/notifications` | admin | Redacted notification audit. |
| GET | `/admin/notifications/:notificationId` | admin | Per-recipient SMTP acceptance audit. |
| POST | `/admin/notifications/:notificationId/retry` | admin | Retry failed notification job. |

### Reports, exports and operational dashboards

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/admin/reports/overview` | admin | GMV, commission and unit-aware fill rate. |
| GET | `/supplier/reports/overview` | supplier-owner | Supplier-scoped metrics. |
| GET | `/admin/reports/categories` | admin | Category throughput grouped by unit. |
| GET | `/admin/exports/orders` | admin | Bounded accounting-ready order CSV. |
| GET | `/admin/exports/settlements` | admin | Bounded platform settlement CSV. |
| GET | `/supplier/exports/settlements` | supplier-owner | Own supplier settlement CSV. |
| GET | `/admin/dashboard` | admin | Readiness, queues and failures. |
| GET | `/supplier/dashboard` | supplier-owner | Own RFQ/order/document readiness. |

## 14. Illustrative request bodies for core flows

Examples target `/api/v1`. Replace synthetic UUIDs, provider placeholders, dates and hashes with authorised current values. Match actual product options; use test data and required authentication/idempotency headers.

### Company, address, membership and verification

`POST /companies`:

```json
{
  "kind": "buyer",
  "name": "Example Procurement Business",
  "tax_id": null,
  "tax_display": "exclusive"
}
```

`POST /companies/{companyId}/addresses`:

```json
{
  "label": "Test receiving site",
  "line1": "10 Example Industrial Road",
  "city": "Example City",
  "region": "Example Region",
  "postal_code": "100001",
  "country": "IN"
}
```

Membership: `POST /companies/{companyId}/members` with `{ "user_id": "<existing-profile-uuid>", "role": "member" }`.

For evidence, first `POST /files/uploads`:

```json
{
  "company_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "filename": "test-verification.pdf",
  "purpose": "verification",
  "mime_type": "application/pdf",
  "size": 1200
}
```

PUT exact declared PDF bytes/MIME to `/files/{fileId}/content`; POST `/confirm`, then submit `{ "file_ids": ["<confirmed-file-uuid>"] }` to the company verification endpoint. Admin decision: `{ "decision": "approved", "note": "Test evidence reviewed." }`.

### Product, tier schedule and stock

`POST /supplier/products`:

```json
{
  "supplier_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  "category_id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  "schema_id": "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  "sku": "EXAMPLE-BOX-001",
  "name": "Example shipping box",
  "unit": "piece",
  "currency": "INR",
  "allowed_options": { "material": ["kraft"], "size": ["small", "large"] },
  "tax_bps": 1800,
  "tax_inclusive": false,
  "inventory_mode": "product"
}
```

`PUT /supplier/products/{productId}/tiers`:

```json
{
  "tiers": [
    { "min_quantity": "100", "unit_price": "10.00" },
    { "min_quantity": "500", "unit_price": "9.00" }
  ]
}
```

`POST /supplier/products/{productId}/inventory-adjustments`:

```json
{
  "configuration": {},
  "delta": "2000",
  "reason": "Initial test stock",
  "request_key": "example_stock_0001"
}
```

Product stock uses empty configuration; configuration tracking needs valid options. Publication requires valid tiers/schema/compliance and supplier approval.

### Price preview, cart and direct quotation

`POST /pricing/preview`:

```json
{
  "product_id": "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  "quantity": "100",
  "configuration": { "material": "kraft", "size": "small" }
}
```

`POST /cart/items`:

```json
{
  "buyer_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "product_id": "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  "quantity": "100",
  "configuration": { "material": "kraft", "size": "small" }
}
```

Revalidate via `POST /cart/validate` with `{ "buyer_id": "<buyer-company-uuid>" }`. Create frozen quotations via `POST /direct-quotations` with an `Idempotency-Key`, for example `example_quote_0001`:

```json
{
  "buyer_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "items": [
    {
      "product_id": "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      "quantity": "100",
      "configuration": { "material": "kraft", "size": "small" }
    }
  ]
}
```

Review each quotation, then `POST /direct-quotations/{quotationId}/accept` with its own key; recover the acceptance before checkout.

### RFQ and immutable offer

`POST /rfqs`:

```json
{
  "buyer_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "supplier_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  "specs": "Quote the selected kraft box configuration for test procurement.",
  "target_price": "9.00",
  "deadline": "2027-01-15T12:00:00Z",
  "items": [
    {
      "product_id": "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      "quantity": "100",
      "configuration": { "material": "kraft", "size": "small" }
    }
  ],
  "file_ids": []
}
```

Submit the draft via `POST /rfqs/{rfqId}/submit`; create supplier offer via `POST /rfqs/{rfqId}/offers` with an idempotency key:

```json
{
  "items": [
    {
      "product_id": "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      "quantity": "100",
      "configuration": { "material": "kraft", "size": "small" },
      "unit_price": "9.00"
    }
  ],
  "delivery_fee": "50.00",
  "delivery_tax_bps": 1800,
  "message": "Test offer for the requested configuration."
}
```

Optional `expires_at` obeys server expiry bounds. Discussion: `{ "message": "Confirm lead time.", "parent_id": null }`; change request: `{ "message": "Please revise quantity." }`. Accept current offer via `/offers/{offerId}/accept` with a key.

### Checkout and test funding

`POST /checkouts` with a new checkout operation key:

```json
{
  "acceptance_id": "ffffffff-ffff-4fff-8fff-ffffffffffff",
  "address_id": "99999999-9999-4999-8999-999999999999"
}
```

`POST /checkouts/{checkoutId}/payment` starts test checkout. Server signature/provider-state verification—not client success—confirms payment.

`POST /payments/verify` uses the application's names, not raw Razorpay field names:

```json
{
  "checkout_id": "88888888-8888-4888-8888-888888888888",
  "order_id": "order_RETURNED_BY_TEST_PROVIDER",
  "payment_id": "pay_RETURNED_BY_TEST_PROVIDER",
  "signature": "ACTUAL_TEST_CALLBACK_SIGNATURE"
}
```

Use actual test callback values. Inspect saved attempts after uncertainty. Demo bank reference `{ "reference": "TEST-TRANSFER-REFERENCE-001" }` still requires evidenced full-value admin confirmation; credit is admin-only, no-payment requires zero total.

### Fulfilment, disputes and PDFs

`POST /orders/{orderId}/transitions`:

```json
{ "state": "packed", "reason": "Test goods packed for dispatch." }
```

Advance `order` → `packed` → `shipped` → `delivered`; tracking precedes shipping.

`POST /orders/{orderId}/disputes`, with an idempotency key:

```json
{ "reason": "Test receiving discrepancy requires supplier review." }
```

Document request: `POST /orders/{orderId}/documents`, `{ "type": "invoice" }`; await generation. Admin revision: `/admin/documents/{documentId}/revisions`, `{ "reason": "Correct document presentation." }`, with key.

### CSV import and reviewed apply

`POST /imports` supports `buyer_order`, `catalogue` and `price_tiers`:

```json
{
  "company_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "type": "buyer_order",
  "csv": "product_id,quantity,configuration\neeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee,100,\"{\"\"material\"\":\"\"kraft\"\",\"\"size\"\":\"\"small\"\"}\"\n"
}
```

Use `GET /import-templates/{type}` for the exact column specification:

| Type | Columns |
|---|---|
| `buyer_order` | Required `quantity`, `configuration`; identify product by `product_id` or unambiguous `sku`, optionally narrowed by `supplier_id`. Configuration is a JSON cell. |
| `catalogue` | `sku`, `product`; product is a schema-validated JSON cell. |
| `price_tiers` | `sku`, `min_quantity`, `unit_price`. |

POST `/imports/{importId}/validate`, review rows, then POST `/apply` with `{ "validation_hash": "<returned-64-character-lowercase-hex>" }`. Correct/revalidate stale or invalid work.

## 15. Database structure and migration history

Application tables live in **`market`**; narrow helper functions and private runtime state live in **`market_private`**. The restricted role receives only defined access, with RLS policies and transaction-local identity claims. Each transaction resets the selected buyer context so pooled connections do not leak another request's scope.

| Area | Main records |
|---|---|
| Identity and organisations | Profiles, admin assignments, companies, memberships, approvers, addresses, verification submissions/evidence, audit events. |
| Catalogue and pricing | Categories, immutable attribute schemas, category rules, supplier profiles, products, product files, quantity tiers, inventory balances/movements, commission schedules. |
| Buying and negotiation | Saved lists/items, per-user company carts/items, RFQs/files/messages, immutable offer versions, direct quotations and commercial acceptances. |
| Checkout and payments | Checkouts, inventory reservations, payment attempts/events, credit approvals and reconciliation cases. |
| Orders and finance | Orders/items/status history, shipments, commission entries, supplier settlements, disputes/messages, frozen snapshots and order reference. |
| Async and bulk work | Domain events/consumptions/failures, background jobs, documents, notification outbox/per-recipient delivery state, import jobs/rows. |
| Private hosted runtime | Encrypted browser sessions, rate windows, worker schedule and restricted access to Auth session/contact information. |

Application migration versions (the existing tracked filenames remain authoritative):

| Version | Purpose |
|---|---|
| `001` | Initial identity/business/catalogue/pricing/files, helper functions, grants and RLS. Requires application role to exist. |
| `002` | Company visibility and constrained initial-owner bootstrap. |
| `003` | Safe membership-existence helper for bootstrap policies. |
| `004` | Empty identity-context handling. |
| `005` | Buying, RFQs/offers, checkout/reservations, funding, orders, disputes and commercial ledger/events. |
| `006` | Commercial snapshot/ledger integrity protections. |
| `007` | Party-access and live-business checks. |
| `008` | RFQ draft attachment handling. |
| `009` | Documents, jobs, notification outbox and imports with associated policies/helpers. |
| `010` | Event failure tracking and worker support. |
| `011` | Immutable order reference. |
| `012` | Explicit missing-document recovery support. |
| `013` | Persisted import previews. |
| `014` | Provider delivery/recipient accounting and payment-initiation state. |
| `015` | Encrypted token storage behind opaque browser-session hashes. |
| `016` | Selected buyer catalogue context and policies. |

Hosted bootstrap additionally supplies the Auth profile trigger, private buckets, category configuration, active Auth-session helper, confirmed notification-contact helper, shared rate limiting and scheduled worker integration. Application migrations alone do not create a complete Supabase deployment. Initial-company-owner creation is constrained to an unassigned creator before the first membership; it is not an open membership self-assignment mechanism.

Commercial snapshots retain the accepted product, tax, delivery, party and commission terms. Subsequent catalogue/address changes do not silently rewrite historic orders. Narrow private `SECURITY DEFINER` helpers have restricted execution grants; the runtime role must not be widened to bypass policy failures.

## 16. Jobs, documents, email and reporting semantics

### Worker cadence

Supabase **`pg_cron` every five minutes** (`*/5 * * * *`) uses `pg_net` to POST `/api/v1/internal/jobs/run`: limit 5, 55-second timeout, Vault `pt_market_worker_secret`. API limits are 1–25/default 10; the local helper sends 10 once.

Runs consume events, expire holds/offers/RFQs, purge deleted files and process leased PDF/notification jobs with bounded retries/backoff. Backlogs require multiple runs; successful dispatch isn't job completion. Application scheduler logs expire after seven days via daily 03:17 cleanup.

### Documents and upload limits

PDF types: `proforma`, `purchase_order`, `invoice`, `receipt`, `packing_list`. Proforma needs live accepted checkout; others require confirmed non-cancelled order. Receipts require gateway/bank funding; packing lists require packing. Frozen inputs, versions/checksums and superseded history are retained; downloads reauthorise.

Uploads allow PDF/PNG/JPEG/WebP/XLSX with MIME/extension/content/size/checksum checks. RFQs accept confirmed buyer PDF/PNG/XLSX; catalogue images require explicit public association. Maximum: direct non-Vercel 10 MiB, Vercel/browser gateway 4 MiB. Checks are not antivirus scanning.

### Email

Auth confirmation/recovery provider configuration is separate from application Gmail notifications. Without SMTP, work is **recorded**, not sent. **Accepted** means SMTP acceptance, not inbox delivery. **Uncertain** requires manual review, not resend. Retry only corrected failures; recipients must be active confirmed company members, excluding reserved demo addresses.

### Metrics and exports

- **Confirmed orders:** non-cancelled confirmed order records.
- **GMV:** non-cancelled merchandise subtotal, excluding tax and delivery, including credit-funded orders.
- **Commission:** recorded ledger entries; not evidence that money was received or paid.
- **Fill rate:** delivered/settled quantity divided by non-cancelled confirmed quantity, **grouped by unit**. Kilograms, pieces and litres are never added together into one quantity percentage.
- Date scope uses inclusive **order creation** timestamps (`date_from`/`date_to`), not delivery or settlement dates.
- Category throughput groups by category and unit.
- Exports are bounded to **1,000** rows; narrow the scope instead of assuming a hidden complete export. Supplier reports/exports require selected-company owner access.

## 17. Deployment checklist

The live application is hosted on Vercel with Supabase services.

1. Deploy source/lockfile, fonts and CA assets with Node API runtime (60-second handler limit). `next.config.ts` traces assets and externalises `pg`/`nodemailer`.
2. Configure server-only production/Supabase environment, restricted pooled URL, session/worker keys, callbacks and optional SMTP/test Razorpay. Exclude owner credentials and local fixtures.
3. Complete hosted bootstrap; verify non-owner/non-`BYPASSRLS` runtime, `sslmode=verify-full` and bundled-CA verification. Keep buckets private.
4. Verify allowed Auth callback URLs and controlled-inbox confirmation/recovery.
5. Configure signed Razorpay **test** events at `/api/v1/webhooks/razorpay`.
6. Set Vault worker secret, HTTPS endpoint and schedule. Endpoint constraint requires `*.vercel.app`; custom domains need a reviewed schema change.
7. Check health/readiness, login/logout, isolation, test funding, downloads and job/notification/reconciliation queues. Readiness alone doesn't test external providers.

## 18. Known limits and troubleshooting

### Limits

- **No live payments, automated refunds or supplier payouts.** Bank/credit/demo settlement records don't move money. Ambiguous captures/refund implications require manual reconciliation.
- PDFs are demonstration documents, not jurisdiction-specific fiscal/e-invoice compliance.
- Fixed-option attributes and INR only; no carrier integration. Team assignment uses existing profiles, not email invitations.
- Hosted bootstrap/fixtures need operator preparation. Jobs are bounded and asynchronous; SMTP acceptance isn't delivery.
- CSV ≤128 KiB, schema history ≤1,000 versions, exports ≤1,000 rows. Broader abuse prevention, monitoring, backups/recovery and legal readiness remain deployment responsibilities.

### Common symptoms

| Symptom | Check / action |
|---|---|
| Private calls fail | Check mode, hosted session/local token, active business and membership. |
| Missing Auth profile | Check trigger; reconcile pre-existing users as operator. |
| Hosted configuration rejected | Check key types, project origin/username and verified TLS. |
| Session unavailable/expired | Configure stable encryption key across instances; re-login after rotation. |
| Origin rejected | Use same origin, browser header and valid Fetch Metadata. |
| Approval/verification required | Complete business review or assign approver as owner. |
| Stale terms/hold/hash | Reread/review/revalidate; restart eligible flow when expired. |
| Idempotency conflict | Recover original result; new key only for genuinely new operation. |
| Payment uncertain | Inspect saved attempt/reconciliation before retrying; don't duplicate provider orders. |
| PDF pending/missing | Inspect worker/document; admin retries failed identity or creates eligible correction. |
| Notification failed/uncertain | Check confirmed contacts/provider; retry corrected failures only. |
| Export too broad | Narrow date/supplier filters to ≤1,000 rows. |
| Migration checksum mismatch | Preserve historical file; add migration, don't conceal drift. |
| Test clone fails | Close source connections; inspect existing isolated database/environment. |

Report method/path, time, request ID, safe error code and redacted reproduction. Exclude credentials, cookies, personal addresses and private documents.
