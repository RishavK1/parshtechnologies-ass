CREATE FUNCTION market_private.background_worker() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT COALESCE(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'internal'='jobs',false);
$$;
CREATE OR REPLACE FUNCTION market_private.commercial_access(buyer uuid,supplier uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT market_private.is_member(buyer) OR market_private.is_member(supplier) OR market_private.is_admin()
   OR market_private.payment_worker() OR market_private.background_worker();
$$;
CREATE OR REPLACE FUNCTION market_private.emit_event(event_key text,kind text,entity uuid,payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT market_private.payment_worker() AND NOT market_private.background_worker() AND
   NOT EXISTS(SELECT 1 FROM market.profiles WHERE id=market_private.user_id() AND status='active') THEN
   RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501';
 END IF;
 INSERT INTO market.domain_events(event_key,kind,entity_id,payload) VALUES(event_key,kind,entity,payload)
   ON CONFLICT ON CONSTRAINT domain_events_event_key_key DO NOTHING;
END $$;

CREATE SEQUENCE market.document_numbers;
CREATE TABLE market.documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 checkout_id uuid NOT NULL REFERENCES market.checkouts(id),
 order_id uuid REFERENCES market.orders(id),
 type text NOT NULL CHECK(type IN ('purchase_order','proforma','invoice','receipt','packing_list')),
 series_number bigint NOT NULL,
 version integer NOT NULL CHECK(version>0),
 revision_reason text,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','generated','failed','superseded')),
 input_snapshot jsonb NOT NULL,
 filename text NOT NULL,
 object_key text,
 sha256 text,
 error_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 generated_at timestamptz,
 UNIQUE(checkout_id,type,version),
 UNIQUE(series_number,version)
);
CREATE INDEX documents_checkout_idx ON market.documents(checkout_id,type,version);
CREATE INDEX documents_order_idx ON market.documents(order_id,created_at);
CREATE TABLE market.background_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 dedupe_key text NOT NULL UNIQUE,
 kind text NOT NULL CHECK(kind IN ('document','notification')),
 entity_id uuid NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','completed','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 max_attempts integer NOT NULL DEFAULT 3 CHECK(max_attempts BETWEEN 1 AND 10),
 run_at timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz,
 lease_token uuid,
 last_error_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz
);
CREATE INDEX jobs_due_idx ON market.background_jobs(state,run_at,lease_until);
CREATE TABLE market.event_consumptions (
 event_id uuid PRIMARY KEY REFERENCES market.domain_events(id),
 processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE market.notification_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_id uuid NOT NULL REFERENCES market.domain_events(id),
 recipient_company_id uuid NOT NULL REFERENCES market.companies(id),
 subject text NOT NULL,
 body text NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','recorded','failed')),
 provider_reference text,
 last_error_code text,
 recorded_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(event_id,recipient_company_id)
);
CREATE TABLE market.import_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES market.companies(id),
 created_by uuid NOT NULL REFERENCES market.profiles(id),
 type text NOT NULL CHECK(type IN ('buyer_order','catalogue','price_tiers')),
 csv_text text NOT NULL CHECK(octet_length(csv_text)<=131072),
 state text NOT NULL DEFAULT 'uploaded' CHECK(state IN ('uploaded','validated','invalid','applied','cancelled')),
 validation_hash text,
 summary jsonb NOT NULL DEFAULT '{}',
 applied_result jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 validated_at timestamptz,
 applied_at timestamptz
);
CREATE INDEX imports_company_idx ON market.import_jobs(company_id,created_at,id);
CREATE TABLE market.import_rows (
 import_id uuid NOT NULL REFERENCES market.import_jobs(id),
 row_number integer NOT NULL,
 source_line integer NOT NULL,
 data jsonb NOT NULL,
 valid boolean NOT NULL,
 errors jsonb NOT NULL DEFAULT '[]',
 PRIMARY KEY(import_id,row_number)
);
ALTER TABLE market.files ADD COLUMN purged_at timestamptz;

DO $$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['documents','background_jobs','event_consumptions','notification_outbox','import_jobs','import_rows'] LOOP
  EXECUTE format('ALTER TABLE market.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON market.%I FROM PUBLIC',tab);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE ON market.%I TO pt_market_app',tab);
 END LOOP;
 FOREACH tab IN ARRAY ARRAY['background_jobs','event_consumptions','notification_outbox'] LOOP
  EXECUTE format('CREATE POLICY service_access ON market.%I FOR ALL USING(market_private.is_admin() OR market_private.background_worker())
    WITH CHECK(market_private.is_admin() OR market_private.background_worker())',tab);
 END LOOP;
 FOREACH tab IN ARRAY ARRAY['domain_events','rfqs','offer_versions','files'] LOOP
  EXECUTE format('CREATE POLICY background_read ON market.%I FOR SELECT USING(market_private.background_worker())',tab);
 END LOOP;
END $$;
CREATE POLICY background_file_update ON market.files FOR UPDATE USING(market_private.background_worker());
CREATE POLICY background_rfq_update ON market.rfqs FOR UPDATE USING(market_private.background_worker());
CREATE POLICY documents_read ON market.documents FOR SELECT USING(market_private.checkout_access(checkout_id));
CREATE POLICY documents_insert ON market.documents FOR INSERT WITH CHECK(market_private.checkout_access(checkout_id));
CREATE POLICY documents_update ON market.documents FOR UPDATE USING(market_private.is_admin() OR market_private.background_worker());
CREATE POLICY imports_read ON market.import_jobs FOR SELECT USING(market_private.is_member(company_id) OR market_private.is_admin());
CREATE POLICY imports_insert ON market.import_jobs FOR INSERT WITH CHECK(created_by=market_private.user_id() AND market_private.is_member(company_id));
CREATE POLICY imports_update ON market.import_jobs FOR UPDATE USING(created_by=market_private.user_id() AND market_private.is_member(company_id));
CREATE FUNCTION market_private.import_owner(import_key uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.import_jobs WHERE id=import_key AND created_by=market_private.user_id() AND market_private.is_member(company_id));
$$;
CREATE POLICY import_rows_read ON market.import_rows FOR SELECT USING(market_private.is_admin() OR EXISTS(SELECT 1 FROM market.import_jobs j WHERE j.id=import_id AND market_private.is_member(j.company_id)));
CREATE POLICY import_rows_insert ON market.import_rows FOR INSERT WITH CHECK(market_private.import_owner(import_id));
CREATE POLICY import_rows_update ON market.import_rows FOR UPDATE USING(market_private.import_owner(import_id));
CREATE POLICY import_rows_delete ON market.import_rows FOR DELETE USING(market_private.import_owner(import_id));
GRANT DELETE ON market.import_rows TO pt_market_app;
GRANT USAGE ON SEQUENCE market.document_numbers TO pt_market_app;

CREATE FUNCTION market_private.document_missing(doc uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM market.documents WHERE id=doc AND market_private.checkout_access(checkout_id)) THEN
  RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501';
 END IF;
 UPDATE market.documents SET state='failed',error_code='FILE_UNAVAILABLE' WHERE id=doc AND state='generated';
END $$;
CREATE FUNCTION market_private.protect_document_input() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF ROW(OLD.checkout_id,OLD.order_id,OLD.type,OLD.series_number,OLD.version,OLD.input_snapshot,OLD.filename,OLD.revision_reason)
   IS DISTINCT FROM ROW(NEW.checkout_id,NEW.order_id,NEW.type,NEW.series_number,NEW.version,NEW.input_snapshot,NEW.filename,NEW.revision_reason) THEN
   RAISE EXCEPTION 'Issued document identity/input is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER document_input_immutable BEFORE UPDATE ON market.documents FOR EACH ROW EXECUTE FUNCTION market_private.protect_document_input();
REVOKE UPDATE ON market.event_consumptions FROM pt_market_app;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA market_private FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA market_private TO pt_market_app;
