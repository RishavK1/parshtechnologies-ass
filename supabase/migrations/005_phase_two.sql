CREATE TABLE market.supplier_terms (
  supplier_id uuid PRIMARY KEY REFERENCES market.companies(id),
  delivery_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK(delivery_fee>=0),
  delivery_tax_bps integer NOT NULL DEFAULT 0 CHECK(delivery_tax_bps BETWEEN 0 AND 10000)
);
CREATE TABLE market.saved_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES market.companies(id),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.saved_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list_id uuid NOT NULL REFERENCES market.saved_lists(id) ON DELETE CASCADE,
  product_id uuid REFERENCES market.products(id),
  supplier_id uuid REFERENCES market.companies(id),
  CHECK(num_nonnulls(product_id,supplier_id)=1)
);
CREATE UNIQUE INDEX saved_product_unique ON market.saved_items(list_id,product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX saved_supplier_unique ON market.saved_items(list_id,supplier_id) WHERE supplier_id IS NOT NULL;
CREATE TABLE market.carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES market.companies(id),
  user_id uuid NOT NULL REFERENCES market.profiles(id),
  UNIQUE(buyer_id,user_id)
);
CREATE TABLE market.cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id uuid NOT NULL REFERENCES market.carts(id),
  product_id uuid NOT NULL REFERENCES market.products(id),
  configuration jsonb NOT NULL,
  configuration_key text NOT NULL,
  quantity numeric(14,4) NOT NULL CHECK(quantity>0),
  UNIQUE(cart_id,product_id,configuration_key)
);
CREATE TABLE market.rfqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES market.companies(id),
  supplier_id uuid NOT NULL REFERENCES market.companies(id),
  created_by uuid NOT NULL REFERENCES market.profiles(id),
  specs text NOT NULL,
  target_price numeric(14,4) CHECK(target_price>=0),
  deadline timestamptz NOT NULL,
  items jsonb NOT NULL CHECK(jsonb_typeof(items)='array'),
  state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','open','offered','changes_requested','accepted','closed')),
  current_version integer NOT NULL DEFAULT 0 CHECK(current_version>=0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rfqs_buyer_idx ON market.rfqs(buyer_id,state,created_at,id);
CREATE INDEX rfqs_supplier_idx ON market.rfqs(supplier_id,state,created_at,id);
CREATE TABLE market.rfq_files (
  rfq_id uuid NOT NULL REFERENCES market.rfqs(id),
  file_id uuid NOT NULL REFERENCES market.files(id),
  PRIMARY KEY(rfq_id,file_id)
);
CREATE TABLE market.rfq_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id uuid NOT NULL REFERENCES market.rfqs(id),
  parent_id uuid REFERENCES market.rfq_messages(id),
  actor_id uuid NOT NULL REFERENCES market.profiles(id),
  kind text NOT NULL CHECK(kind IN ('message','change_request','offer')),
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.offer_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id uuid NOT NULL REFERENCES market.rfqs(id),
  version integer NOT NULL CHECK(version>0),
  snapshot jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_by uuid NOT NULL REFERENCES market.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(rfq_id,version)
);
CREATE TABLE market.direct_quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES market.companies(id),
  supplier_id uuid NOT NULL REFERENCES market.companies(id),
  snapshot jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.commercial_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES market.companies(id),
  supplier_id uuid NOT NULL REFERENCES market.companies(id),
  offer_id uuid UNIQUE REFERENCES market.offer_versions(id),
  quotation_id uuid UNIQUE REFERENCES market.direct_quotations(id),
  accepted_by uuid NOT NULL REFERENCES market.profiles(id),
  accepted_at timestamptz NOT NULL,
  CHECK(num_nonnulls(offer_id,quotation_id)=1)
);
CREATE TABLE market.checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  acceptance_id uuid NOT NULL UNIQUE REFERENCES market.commercial_acceptances(id),
  buyer_id uuid NOT NULL REFERENCES market.companies(id),
  supplier_id uuid NOT NULL REFERENCES market.companies(id),
  initiated_by uuid NOT NULL REFERENCES market.profiles(id),
  snapshot jsonb NOT NULL,
  address_snapshot jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','expired','cancelled','confirmed','reconciliation')),
  funding text NOT NULL DEFAULT 'none' CHECK(funding IN ('none','gateway','bank_transfer','credit','no_payment_required')),
  transfer_reference text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checkout_buyer_idx ON market.checkouts(buyer_id,state,created_at,id);
CREATE TABLE market.inventory_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES market.checkouts(id),
  product_id uuid NOT NULL REFERENCES market.products(id),
  configuration_key text NOT NULL,
  quantity numeric(14,4) NOT NULL CHECK(quantity>0),
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'held' CHECK(state IN ('held','released','consumed')),
  UNIQUE(checkout_id,product_id,configuration_key)
);
CREATE INDEX reservation_stock_idx ON market.inventory_reservations(product_id,configuration_key,state,expires_at);
CREATE TABLE market.payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL UNIQUE REFERENCES market.checkouts(id),
  provider_order_id text NOT NULL UNIQUE,
  provider_payment_id text UNIQUE,
  amount numeric(14,2) NOT NULL CHECK(amount>=0),
  currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','authorized','captured','failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL UNIQUE,
  body_hash text NOT NULL,
  payment_id uuid NOT NULL REFERENCES market.payment_attempts(id),
  kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.credit_approvals (
  checkout_id uuid PRIMARY KEY REFERENCES market.checkouts(id),
  approved_by uuid NOT NULL REFERENCES market.profiles(id),
  amount numeric(14,2) NOT NULL CHECK(amount>=0),
  evidence text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL UNIQUE REFERENCES market.checkouts(id),
  buyer_id uuid NOT NULL REFERENCES market.companies(id),
  supplier_id uuid NOT NULL REFERENCES market.companies(id),
  snapshot jsonb NOT NULL,
  address_snapshot jsonb NOT NULL,
  state text NOT NULL DEFAULT 'order' CHECK(state IN ('order','packed','shipped','delivered','settled','cancelled')),
  funding text NOT NULL CHECK(funding IN ('gateway','bank_transfer','credit','no_payment_required')),
  refund_state text NOT NULL DEFAULT 'none' CHECK(refund_state IN ('none','manual_required','confirmed_demo')),
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_buyer_idx ON market.orders(buyer_id,state,created_at,id);
CREATE INDEX orders_supplier_idx ON market.orders(supplier_id,state,created_at,id);
CREATE TABLE market.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES market.orders(id),
  product_id uuid NOT NULL REFERENCES market.products(id),
  category_id uuid NOT NULL REFERENCES market.categories(id),
  quantity numeric(14,4) NOT NULL CHECK(quantity>0),
  snapshot jsonb NOT NULL
);
CREATE INDEX order_items_category_idx ON market.order_items(category_id,order_id);
CREATE TABLE market.order_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES market.orders(id),
  actor_id uuid REFERENCES market.profiles(id),
  state text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES market.orders(id),
  carrier text NOT NULL,
  tracking_reference text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.commission_entries (
  order_id uuid PRIMARY KEY REFERENCES market.orders(id),
  amount numeric(14,2) NOT NULL CHECK(amount>=0),
  state text NOT NULL DEFAULT 'recorded' CHECK(state IN ('recorded','void'))
);
CREATE TABLE market.supplier_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES market.orders(id),
  supplier_id uuid NOT NULL REFERENCES market.companies(id),
  amount numeric(14,2) NOT NULL CHECK(amount>=0),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','settled_demo','void')),
  evidence text,
  confirmed_by uuid REFERENCES market.profiles(id)
);
CREATE TABLE market.disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES market.orders(id),
  opened_by uuid NOT NULL REFERENCES market.profiles(id),
  reason text NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved')),
  resolution text,
  resolved_by uuid REFERENCES market.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.dispute_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id uuid NOT NULL REFERENCES market.disputes(id),
  actor_id uuid NOT NULL REFERENCES market.profiles(id),
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.payment_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES market.checkouts(id),
  reason text NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved')),
  resolution text,
  resolved_by uuid REFERENCES market.profiles(id),
  UNIQUE(checkout_id,reason)
);
CREATE TABLE market.domain_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL UNIQUE,
  kind text NOT NULL,
  entity_id uuid NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.command_keys (
  actor_id uuid NOT NULL REFERENCES market.profiles(id),
  operation text NOT NULL,
  key text NOT NULL,
  body_hash text NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY(actor_id,operation,key)
);

CREATE FUNCTION market_private.payment_worker() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT COALESCE(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'internal'='payments',false);
$$;
CREATE FUNCTION market_private.commercial_access(buyer uuid,supplier uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT market_private.is_member(buyer) OR market_private.is_member(supplier) OR market_private.is_admin() OR market_private.payment_worker();
$$;
CREATE FUNCTION market_private.rfq_access(rfq uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.rfqs WHERE id=rfq AND market_private.commercial_access(buyer_id,supplier_id));
$$;
CREATE FUNCTION market_private.checkout_access(checkout uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.checkouts WHERE id=checkout AND market_private.commercial_access(buyer_id,supplier_id));
$$;
CREATE FUNCTION market_private.order_access(order_key uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.orders WHERE id=order_key AND market_private.commercial_access(buyer_id,supplier_id));
$$;
CREATE FUNCTION market_private.cart_access(cart uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.carts WHERE id=cart AND user_id=market_private.user_id() AND market_private.is_member(buyer_id));
$$;
CREATE FUNCTION market_private.list_access(list_key uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.saved_lists WHERE id=list_key AND market_private.is_member(buyer_id));
$$;
CREATE FUNCTION market_private.payment_access(payment uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.payment_attempts WHERE id=payment AND market_private.checkout_access(checkout_id));
$$;
CREATE FUNCTION market_private.dispute_access(dispute uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.disputes WHERE id=dispute AND market_private.order_access(order_id));
$$;
CREATE FUNCTION market_private.business_ready(company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.companies WHERE id=company AND status='active' AND verification_status='approved');
$$;
DO $$
DECLARE tab text; expression text;
BEGIN
 FOR tab,expression IN SELECT * FROM (VALUES
 ('supplier_terms','market_private.is_member(supplier_id,true) OR market_private.is_admin() OR market_private.supplier_live(supplier_id)'),
 ('saved_lists','market_private.is_member(buyer_id)'),
 ('saved_items','market_private.list_access(list_id)'),
 ('carts','user_id=market_private.user_id() AND market_private.is_member(buyer_id)'),
 ('cart_items','market_private.cart_access(cart_id)'),
 ('rfqs','market_private.is_member(buyer_id) OR (state<>''draft'' AND market_private.is_member(supplier_id)) OR market_private.is_admin()'),
 ('rfq_files','market_private.rfq_access(rfq_id)'),
 ('rfq_messages','market_private.rfq_access(rfq_id)'),
 ('offer_versions','market_private.rfq_access(rfq_id)'),
 ('direct_quotations','market_private.commercial_access(buyer_id,supplier_id)'),
 ('commercial_acceptances','market_private.commercial_access(buyer_id,supplier_id)'),
 ('checkouts','market_private.commercial_access(buyer_id,supplier_id)'),
 ('inventory_reservations','market_private.checkout_access(checkout_id)'),
 ('payment_attempts','market_private.checkout_access(checkout_id)'),
 ('payment_events','market_private.payment_access(payment_id)'),
 ('credit_approvals','market_private.checkout_access(checkout_id)'),
 ('orders','market_private.commercial_access(buyer_id,supplier_id)'),
 ('order_items','market_private.order_access(order_id)'),
 ('order_status_events','market_private.order_access(order_id)'),
 ('shipments','market_private.order_access(order_id)'),
 ('commission_entries','market_private.order_access(order_id)'),
 ('supplier_settlements','market_private.is_member(supplier_id) OR market_private.is_admin() OR market_private.payment_worker()'),
 ('disputes','market_private.order_access(order_id)'),
 ('dispute_messages','market_private.dispute_access(dispute_id)'),
 ('payment_reconciliations','market_private.is_admin() OR market_private.payment_worker()'),
 ('domain_events','market_private.is_admin() OR market_private.payment_worker()'),
 ('command_keys','actor_id=market_private.user_id()')
 ) AS policies(name,rule) LOOP
   EXECUTE format('ALTER TABLE market.%I ENABLE ROW LEVEL SECURITY',tab);
   EXECUTE format('REVOKE ALL ON market.%I FROM PUBLIC',tab);
   EXECUTE format('CREATE POLICY read_access ON market.%I FOR SELECT USING (%s)',tab,expression);
   EXECUTE format('CREATE POLICY insert_access ON market.%I FOR INSERT WITH CHECK (%s)',tab,expression);
   EXECUTE format('CREATE POLICY update_access ON market.%I FOR UPDATE USING (%s) WITH CHECK (%s)',tab,expression,expression);
   GRANT USAGE ON SCHEMA market TO pt_market_app;
   EXECUTE format('GRANT SELECT,INSERT,UPDATE ON market.%I TO pt_market_app',tab);
 END LOOP;
END $$;
CREATE POLICY cart_delete ON market.cart_items FOR DELETE USING(market_private.cart_access(cart_id));
CREATE POLICY saved_delete ON market.saved_items FOR DELETE USING(market_private.list_access(list_id));
CREATE POLICY list_delete ON market.saved_lists FOR DELETE USING(market_private.is_member(buyer_id));
GRANT DELETE ON market.cart_items,market.saved_items,market.saved_lists TO pt_market_app;
REVOKE UPDATE ON market.offer_versions,market.direct_quotations,market.commercial_acceptances,market.order_items,
 market.order_status_events,market.domain_events,market.payment_events,market.command_keys FROM pt_market_app;
-- Events are inserted by authorised services, but not readable by normal users.
DROP POLICY insert_access ON market.domain_events;
CREATE POLICY event_insert ON market.domain_events FOR INSERT WITH CHECK(market_private.user_id() IS NOT NULL OR market_private.payment_worker());
DROP POLICY insert_access ON market.supplier_terms;
DROP POLICY update_access ON market.supplier_terms;
CREATE POLICY terms_insert ON market.supplier_terms FOR INSERT WITH CHECK(market_private.is_member(supplier_id,true) OR market_private.is_admin());
CREATE POLICY terms_update ON market.supplier_terms FOR UPDATE USING(market_private.is_member(supplier_id,true) OR market_private.is_admin());
DROP POLICY insert_access ON market.supplier_settlements;
CREATE POLICY settlement_insert ON market.supplier_settlements FOR INSERT WITH CHECK(market_private.order_access(order_id));
DROP POLICY insert_access ON market.payment_reconciliations;
CREATE POLICY reconciliation_insert ON market.payment_reconciliations FOR INSERT WITH CHECK(market_private.checkout_access(checkout_id));
CREATE FUNCTION market_private.void_settlement(order_key uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT market_private.order_access(order_key) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 UPDATE market.supplier_settlements SET state='void' WHERE order_id=order_key AND state='pending';
END $$;

-- Assigned suppliers need RFQ attachments, but not arbitrary buyer paperwork.
CREATE FUNCTION market_private.rfq_file_access(file uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.rfq_files f JOIN market.rfqs r ON r.id=f.rfq_id
   WHERE f.file_id=file AND r.state<>'draft' AND market_private.commercial_access(r.buyer_id,r.supplier_id));
$$;
CREATE POLICY rfq_attachment_read ON market.files FOR SELECT USING(market_private.rfq_file_access(id));

-- Inventory functions lock balances in deterministic product/key order.
CREATE FUNCTION market_private.reserve_stock(checkout uuid,at_time timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c market.checkouts; line jsonb; key text; expired numeric; stock market.inventory_balances; amount numeric;
BEGIN
 SELECT * INTO c FROM market.checkouts WHERE id=checkout;
 IF c.id IS NULL OR NOT market_private.checkout_access(checkout) OR c.state<>'pending' THEN
   RAISE EXCEPTION 'Invalid checkout' USING ERRCODE='42501';
 END IF;
 FOR line IN SELECT jsonb_build_object('product_id',value->>'product_id','stock_key',value->>'stock_key',
   'quantity',sum((value->>'quantity')::numeric))
   FROM jsonb_array_elements(c.snapshot->'items') WHERE value->>'inventory_mode'<>'none'
   GROUP BY value->>'product_id',value->>'stock_key' ORDER BY value->>'product_id',value->>'stock_key' LOOP
   key:=line->>'stock_key'; amount:=(line->>'quantity')::numeric;
   SELECT * INTO stock FROM market.inventory_balances WHERE product_id=(line->>'product_id')::uuid AND configuration_key=key FOR UPDATE;
   IF stock.product_id IS NULL THEN RAISE EXCEPTION 'Insufficient stock' USING ERRCODE='P0002'; END IF;
   WITH released AS (UPDATE market.inventory_reservations SET state='released'
     WHERE product_id=stock.product_id AND configuration_key=key AND state='held' AND expires_at<=at_time RETURNING quantity)
     SELECT COALESCE(sum(quantity),0) INTO expired FROM released;
   UPDATE market.inventory_balances SET reserved=reserved-expired WHERE product_id=stock.product_id AND configuration_key=key RETURNING * INTO stock;
   IF stock.quantity-stock.reserved<amount THEN RAISE EXCEPTION 'Insufficient stock' USING ERRCODE='P0002'; END IF;
   UPDATE market.inventory_balances SET reserved=reserved+amount WHERE product_id=stock.product_id AND configuration_key=key;
   INSERT INTO market.inventory_reservations(checkout_id,product_id,configuration_key,quantity,expires_at)
     VALUES(checkout,stock.product_id,key,amount,c.expires_at);
 END LOOP;
END $$;
CREATE FUNCTION market_private.finish_stock(checkout uuid,consume boolean,at_time timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r market.inventory_reservations; invalid boolean:=false; c market.checkouts;
BEGIN
 IF NOT market_private.checkout_access(checkout) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM market.checkouts WHERE id=checkout;
 -- Acquire every balance before any reservation lock, matching reserve_stock.
 FOR r IN SELECT * FROM market.inventory_reservations WHERE checkout_id=checkout ORDER BY product_id,configuration_key LOOP
   PERFORM 1 FROM market.inventory_balances WHERE product_id=r.product_id AND configuration_key=r.configuration_key FOR UPDATE;
 END LOOP;
 IF consume AND EXISTS(SELECT 1 FROM market.inventory_reservations WHERE checkout_id=checkout AND (state<>'held' OR expires_at<=at_time)) THEN RETURN false; END IF;
 FOR r IN SELECT * FROM market.inventory_reservations WHERE checkout_id=checkout AND state='held' ORDER BY product_id,configuration_key FOR UPDATE LOOP
   UPDATE market.inventory_balances SET reserved=reserved-r.quantity,quantity=quantity-CASE WHEN consume THEN r.quantity ELSE 0 END
     WHERE product_id=r.product_id AND configuration_key=r.configuration_key;
   UPDATE market.inventory_reservations SET state=CASE WHEN consume THEN 'consumed' ELSE 'released' END WHERE id=r.id;
   IF consume THEN INSERT INTO market.inventory_movements(product_id,configuration_key,delta,reason,actor_id,request_key)
     VALUES(r.product_id,r.configuration_key,-r.quantity,'Order confirmed',c.initiated_by,'checkout-'||r.id::text); END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE FUNCTION market_private.restore_order_stock(order_key uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r market.inventory_reservations; o market.orders; c market.checkouts;
BEGIN
 IF NOT market_private.order_access(order_key) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM market.orders WHERE id=order_key;
 SELECT * INTO c FROM market.checkouts WHERE id=o.checkout_id;
 FOR r IN SELECT * FROM market.inventory_reservations WHERE checkout_id=o.checkout_id AND state='consumed' ORDER BY product_id,configuration_key LOOP
   UPDATE market.inventory_balances SET quantity=quantity+r.quantity WHERE product_id=r.product_id AND configuration_key=r.configuration_key;
   INSERT INTO market.inventory_movements(product_id,configuration_key,delta,reason,actor_id,request_key)
    VALUES(r.product_id,r.configuration_key,r.quantity,'Order cancelled',c.initiated_by,'cancel-'||r.id::text);
 END LOOP;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA market_private FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA market_private TO pt_market_app;
