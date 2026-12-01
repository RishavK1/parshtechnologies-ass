-- Application tables live outside Supabase's default exposed public schema.
-- Browser clients must use server APIs for mutations, not a service-role key.
CREATE SCHEMA market;
CREATE SCHEMA market_private;
REVOKE ALL ON SCHEMA market, market_private FROM PUBLIC;

CREATE TABLE market.profiles (
  id uuid PRIMARY KEY,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 160),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.admin_users (
  user_id uuid PRIMARY KEY REFERENCES market.profiles(id)
);
CREATE TABLE market.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('buyer','supplier')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  tax_id text,
  tax_display text NOT NULL DEFAULT 'exclusive' CHECK (tax_display IN ('inclusive','exclusive')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified','pending','approved','rejected','changes_requested')),
  created_by uuid NOT NULL REFERENCES market.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES market.companies(id),
  user_id uuid NOT NULL REFERENCES market.profiles(id),
  role text NOT NULL CHECK (role IN ('owner','member')),
  UNIQUE(company_id,user_id),
  UNIQUE(id,company_id)
);
CREATE INDEX memberships_user_idx ON market.memberships(user_id,company_id);
CREATE TABLE market.approvers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES market.companies(id),
  member_id uuid NOT NULL,
  FOREIGN KEY (member_id,company_id) REFERENCES market.memberships(id,company_id) ON DELETE CASCADE,
  UNIQUE(company_id,member_id)
);
CREATE TABLE market.addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES market.companies(id),
  label text NOT NULL,
  line1 text NOT NULL,
  city text NOT NULL,
  region text NOT NULL,
  postal_code text NOT NULL,
  country text NOT NULL DEFAULT 'IN',
  archived boolean NOT NULL DEFAULT false
);
CREATE INDEX addresses_company_idx ON market.addresses(company_id);
CREATE TABLE market.files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES market.companies(id),
  uploaded_by uuid NOT NULL REFERENCES market.profiles(id),
  filename text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('verification','product_image','compliance','rfq')),
  mime_type text NOT NULL,
  expected_size integer NOT NULL CHECK (expected_size BETWEEN 1 AND 10485760),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','uploaded','ready','deleted')),
  sha256 text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_company_idx ON market.files(company_id);
CREATE TABLE market.verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES market.companies(id),
  submitted_by uuid NOT NULL REFERENCES market.profiles(id),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected','changes_requested')),
  note text,
  reviewed_by uuid REFERENCES market.profiles(id),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);
CREATE UNIQUE INDEX one_pending_verification ON market.verifications(company_id) WHERE state='pending';
CREATE TABLE market.verification_files (
  verification_id uuid NOT NULL REFERENCES market.verifications(id),
  file_id uuid NOT NULL REFERENCES market.files(id),
  PRIMARY KEY(verification_id,file_id)
);
CREATE TABLE market.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  slug text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.attribute_schemas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES market.categories(id),
  version integer NOT NULL CHECK (version > 0),
  definitions jsonb NOT NULL CHECK (jsonb_typeof(definitions)='object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(category_id,version),
  UNIQUE(id,category_id)
);
CREATE TABLE market.category_rules (
  category_id uuid PRIMARY KEY REFERENCES market.categories(id),
  moq numeric(14,4) NOT NULL CHECK (moq>0),
  pack_size numeric(14,4) NOT NULL CHECK (pack_size>0),
  lead_time_days integer NOT NULL CHECK (lead_time_days BETWEEN 0 AND 3650),
  required_compliance text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE market.supplier_profiles (
  company_id uuid PRIMARY KEY REFERENCES market.companies(id),
  public_name text NOT NULL CHECK (length(public_name) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '',
  category_ids uuid[] NOT NULL DEFAULT '{}'
);
CREATE TABLE market.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES market.companies(id),
  category_id uuid NOT NULL REFERENCES market.categories(id),
  schema_id uuid NOT NULL,
  FOREIGN KEY(schema_id,category_id) REFERENCES market.attribute_schemas(id,category_id),
  sku text NOT NULL CHECK (length(sku) BETWEEN 1 AND 80),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','published','archived')),
  unit text NOT NULL DEFAULT 'piece',
  currency text NOT NULL DEFAULT 'INR' CHECK (currency='INR'),
  allowed_options jsonb NOT NULL DEFAULT '{}',
  excluded_combinations jsonb NOT NULL DEFAULT '[]',
  option_adjustments jsonb NOT NULL DEFAULT '{}',
  moq numeric(14,4) CHECK (moq>0),
  pack_size numeric(14,4) CHECK (pack_size>0),
  lead_time_days integer CHECK (lead_time_days BETWEEN 0 AND 3650),
  tax_bps integer NOT NULL CHECK (tax_bps BETWEEN 0 AND 10000),
  tax_inclusive boolean NOT NULL DEFAULT false,
  inventory_mode text NOT NULL DEFAULT 'none' CHECK (inventory_mode IN ('none','product','configuration')),
  search_vector tsvector GENERATED ALWAYS AS
    (to_tsvector('simple', coalesce(name,'') || ' ' || coalesce(description,'') || ' ' || sku)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(supplier_id,sku)
);
CREATE INDEX products_category_idx ON market.products(category_id,state,created_at,id);
CREATE INDEX products_supplier_idx ON market.products(supplier_id,state,created_at,id);
CREATE INDEX products_search_idx ON market.products USING gin(search_vector);
CREATE TABLE market.product_files (
  product_id uuid NOT NULL REFERENCES market.products(id),
  file_id uuid NOT NULL REFERENCES market.files(id),
  compliance_type text,
  public boolean NOT NULL DEFAULT false,
  PRIMARY KEY(product_id,file_id)
);
CREATE TABLE market.price_tiers (
  product_id uuid NOT NULL REFERENCES market.products(id),
  min_quantity numeric(14,4) NOT NULL CHECK (min_quantity>0),
  unit_price numeric(14,4) NOT NULL CHECK (unit_price>=0),
  PRIMARY KEY(product_id,min_quantity)
);
CREATE TABLE market.inventory_balances (
  product_id uuid NOT NULL REFERENCES market.products(id),
  configuration_key text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '{}',
  quantity numeric(14,4) NOT NULL DEFAULT 0 CHECK (quantity>=0),
  reserved numeric(14,4) NOT NULL DEFAULT 0 CHECK (reserved>=0 AND reserved<=quantity),
  PRIMARY KEY(product_id,configuration_key)
);
CREATE TABLE market.inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES market.products(id),
  configuration_key text NOT NULL,
  delta numeric(14,4) NOT NULL CHECK (delta<>0),
  reason text NOT NULL,
  actor_id uuid NOT NULL REFERENCES market.profiles(id),
  request_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(product_id,request_key)
);
CREATE TABLE market.commission_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid REFERENCES market.categories(id),
  supplier_id uuid REFERENCES market.companies(id),
  rate_bps integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  CHECK (category_id IS NULL OR supplier_id IS NULL),
  CHECK (ends_at IS NULL OR ends_at>starts_at)
);
CREATE INDEX commission_scope_idx ON market.commission_rules(supplier_id,category_id,starts_at);
CREATE TABLE market.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES market.profiles(id),
  action text NOT NULL,
  entity_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_date_idx ON market.audit_events(created_at DESC,id);

CREATE FUNCTION market_private.user_id() RETURNS uuid LANGUAGE sql STABLE
SET search_path='' AS $$
  SELECT nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid;
$$;
CREATE FUNCTION market_private.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.admin_users a JOIN market.profiles p ON p.id=a.user_id
    WHERE a.user_id=market_private.user_id() AND p.status='active');
$$;
CREATE FUNCTION market_private.is_member(company uuid, owner_only boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.memberships m
    JOIN market.profiles p ON p.id=m.user_id JOIN market.companies c ON c.id=m.company_id
    WHERE m.company_id=company AND m.user_id=market_private.user_id()
    AND p.status='active' AND c.status='active' AND (NOT owner_only OR m.role='owner'));
$$;
CREATE FUNCTION market_private.created_company(company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.companies WHERE id=company AND created_by=market_private.user_id());
$$;
CREATE FUNCTION market_private.supplier_live(company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.companies WHERE id=company AND kind='supplier'
    AND status='active' AND verification_status='approved');
$$;
CREATE FUNCTION market_private.supplier_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.memberships m JOIN market.companies c ON c.id=m.company_id
    WHERE m.user_id=market_private.user_id() AND c.kind='supplier');
$$;
CREATE FUNCTION market_private.owns_product(product uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.products WHERE id=product AND market_private.is_member(supplier_id,true));
$$;
CREATE FUNCTION market_private.public_product(product uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.products p JOIN market.categories c ON c.id=p.category_id
    WHERE p.id=product AND p.state='published' AND c.active AND market_private.supplier_live(p.supplier_id)
    AND NOT market_private.supplier_actor());
$$;

-- Serialise membership changes on the company row to protect the final owner.
CREATE FUNCTION market_private.protect_last_owner() RETURNS trigger LANGUAGE plpgsql
SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM market.companies WHERE id=OLD.company_id FOR UPDATE;
  IF OLD.role='owner' AND (TG_OP='DELETE' OR NEW.role<>'owner') AND
    (SELECT count(*) FROM market.memberships WHERE company_id=OLD.company_id AND role='owner')<=1 THEN
    RAISE EXCEPTION 'Cannot remove the last owner' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_last_owner BEFORE UPDATE OR DELETE ON market.memberships
FOR EACH ROW EXECUTE FUNCTION market_private.protect_last_owner();

DO $$
DECLARE tab text;
BEGIN
  FOR tab IN SELECT tablename FROM pg_tables WHERE schemaname='market' LOOP
    EXECUTE format('ALTER TABLE market.%I ENABLE ROW LEVEL SECURITY',tab);
    EXECUTE format('REVOKE ALL ON market.%I FROM PUBLIC',tab);
  END LOOP;
END $$;

CREATE POLICY profile_read ON market.profiles FOR SELECT USING
  (id=market_private.user_id() OR market_private.is_admin() OR EXISTS(
    SELECT 1 FROM market.memberships m WHERE m.user_id=profiles.id AND market_private.is_member(m.company_id)));
CREATE POLICY profile_edit ON market.profiles FOR UPDATE USING
  ((id=market_private.user_id() AND status='active') OR market_private.is_admin())
  WITH CHECK ((id=market_private.user_id() AND status='active') OR market_private.is_admin());
CREATE POLICY admin_read ON market.admin_users FOR SELECT USING (market_private.is_admin());
CREATE POLICY company_read ON market.companies FOR SELECT USING
  (market_private.is_member(id) OR market_private.is_admin() OR created_by=market_private.user_id());
CREATE POLICY company_insert ON market.companies FOR INSERT WITH CHECK (created_by=market_private.user_id());
CREATE POLICY company_edit ON market.companies FOR UPDATE USING
  (market_private.is_member(id,true) OR market_private.is_admin());
CREATE POLICY member_read ON market.memberships FOR SELECT USING
  (market_private.is_member(company_id) OR market_private.is_admin());
CREATE POLICY member_insert ON market.memberships FOR INSERT WITH CHECK
  (market_private.is_member(company_id,true) OR market_private.is_admin()
   OR (market_private.created_company(company_id) AND user_id=market_private.user_id() AND role='owner'));
CREATE POLICY member_edit ON market.memberships FOR UPDATE USING
  (market_private.is_member(company_id,true) OR market_private.is_admin())
  WITH CHECK (market_private.is_member(company_id,true) OR market_private.is_admin());
CREATE POLICY member_delete ON market.memberships FOR DELETE USING
  (market_private.is_member(company_id,true) OR market_private.is_admin());

DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['addresses','approvers','files','verifications'] LOOP
    EXECUTE format('CREATE POLICY tenant_read ON market.%I FOR SELECT USING
      (market_private.is_member(company_id) OR market_private.is_admin())',tab);
    EXECUTE format('CREATE POLICY tenant_insert ON market.%I FOR INSERT WITH CHECK
      (market_private.is_member(company_id,true) OR market_private.is_admin())',tab);
    EXECUTE format('CREATE POLICY tenant_update ON market.%I FOR UPDATE USING
      (market_private.is_member(company_id,true) OR market_private.is_admin()) WITH CHECK
      (market_private.is_member(company_id,true) OR market_private.is_admin())',tab);
  END LOOP;
END $$;
CREATE POLICY approver_delete ON market.approvers FOR DELETE USING
  (market_private.is_member(company_id,true) OR market_private.is_admin());
CREATE POLICY verification_file_read ON market.verification_files FOR SELECT USING
  (EXISTS(SELECT 1 FROM market.verifications v WHERE v.id=verification_id));
CREATE POLICY verification_file_insert ON market.verification_files FOR INSERT WITH CHECK
  (EXISTS(SELECT 1 FROM market.verifications v WHERE v.id=verification_id AND market_private.is_member(v.company_id,true))
   AND EXISTS(SELECT 1 FROM market.files f WHERE f.id=file_id AND f.state='ready'));
CREATE FUNCTION market_private.public_file(file uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.product_files pf JOIN market.files f ON f.id=pf.file_id
    WHERE pf.file_id=file AND pf.public AND f.state='ready' AND market_private.public_product(pf.product_id));
$$;
CREATE POLICY public_file_read ON market.files FOR SELECT USING (market_private.public_file(id));

DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['categories','attribute_schemas','category_rules'] LOOP
    EXECUTE format('CREATE POLICY public_read ON market.%I FOR SELECT USING (true)',tab);
    EXECUTE format('CREATE POLICY admin_insert ON market.%I FOR INSERT WITH CHECK (market_private.is_admin())',tab);
  END LOOP;
  FOREACH tab IN ARRAY ARRAY['categories','category_rules'] LOOP
    EXECUTE format('CREATE POLICY admin_update ON market.%I FOR UPDATE USING (market_private.is_admin())',tab);
  END LOOP;
END $$;
CREATE POLICY supplier_profile_read ON market.supplier_profiles FOR SELECT USING
  (market_private.supplier_live(company_id) OR market_private.is_member(company_id) OR market_private.is_admin());
CREATE POLICY supplier_profile_insert ON market.supplier_profiles FOR INSERT WITH CHECK
  (market_private.is_member(company_id,true) OR market_private.is_admin());
CREATE POLICY supplier_profile_update ON market.supplier_profiles FOR UPDATE USING
  (market_private.is_member(company_id,true) OR market_private.is_admin());
CREATE POLICY product_read ON market.products FOR SELECT USING
  (market_private.public_product(id) OR market_private.is_member(supplier_id) OR market_private.is_admin());
CREATE POLICY product_insert ON market.products FOR INSERT WITH CHECK
  (market_private.is_member(supplier_id,true) OR market_private.is_admin());
CREATE POLICY product_update ON market.products FOR UPDATE USING
  (market_private.is_member(supplier_id,true) OR market_private.is_admin())
  WITH CHECK (market_private.is_member(supplier_id,true) OR market_private.is_admin());
DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['price_tiers','product_files'] LOOP
    EXECUTE format('CREATE POLICY product_read ON market.%I FOR SELECT USING
      (market_private.owns_product(product_id) OR market_private.public_product(product_id) OR market_private.is_admin())',tab);
    EXECUTE format('CREATE POLICY product_insert ON market.%I FOR INSERT WITH CHECK
      (market_private.owns_product(product_id) OR market_private.is_admin())',tab);
    EXECUTE format('CREATE POLICY product_delete ON market.%I FOR DELETE USING
      (market_private.owns_product(product_id) OR market_private.is_admin())',tab);
  END LOOP;
  FOREACH tab IN ARRAY ARRAY['inventory_balances','inventory_movements'] LOOP
    EXECUTE format('CREATE POLICY stock_read ON market.%I FOR SELECT USING
      (market_private.owns_product(product_id) OR market_private.is_admin())',tab);
    EXECUTE format('CREATE POLICY stock_insert ON market.%I FOR INSERT WITH CHECK
      (market_private.owns_product(product_id) OR market_private.is_admin())',tab);
  END LOOP;
END $$;
CREATE POLICY stock_update ON market.inventory_balances FOR UPDATE USING
  (market_private.owns_product(product_id) OR market_private.is_admin());
CREATE FUNCTION market_private.available_stock(product uuid, config_key text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT quantity-reserved FROM market.inventory_balances
  WHERE product_id=product AND configuration_key=config_key
    AND (market_private.public_product(product) OR market_private.owns_product(product) OR market_private.is_admin());
$$;
CREATE POLICY commission_read ON market.commission_rules FOR SELECT USING (market_private.is_admin());
CREATE POLICY commission_insert ON market.commission_rules FOR INSERT WITH CHECK (market_private.is_admin());
CREATE POLICY commission_update ON market.commission_rules FOR UPDATE USING (market_private.is_admin());

-- Pricing can read only the effective rate, not the supplier's private accounting.
CREATE FUNCTION market_private.commission_rate(supplier uuid, category uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT rate_bps FROM market.commission_rules
  WHERE (supplier_id=supplier OR (supplier_id IS NULL AND category_id=category)
    OR (supplier_id IS NULL AND category_id IS NULL))
    AND starts_at<=now() AND (ends_at IS NULL OR ends_at>now())
  ORDER BY (supplier_id IS NOT NULL) DESC,(category_id IS NOT NULL) DESC,starts_at DESC
  LIMIT 1;
$$;
CREATE POLICY audit_read ON market.audit_events FOR SELECT USING (market_private.is_admin());
CREATE POLICY audit_insert ON market.audit_events FOR INSERT WITH CHECK (actor_id=market_private.user_id());

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA market_private FROM PUBLIC;
-- The local role is created by scripts/setup-local.py, never by an application request.
GRANT USAGE ON SCHEMA market, market_private TO pt_market_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA market TO pt_market_app;
REVOKE INSERT,UPDATE,DELETE ON market.profiles,market.admin_users FROM pt_market_app;
GRANT UPDATE ON market.profiles TO pt_market_app;
REVOKE UPDATE,DELETE ON market.audit_events,market.inventory_movements,market.attribute_schemas FROM pt_market_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA market_private TO pt_market_app;

-- No schema is exposed to Supabase anon/authenticated roles by this migration.
-- Configure real server identity and explicit grants before hosted integration.
