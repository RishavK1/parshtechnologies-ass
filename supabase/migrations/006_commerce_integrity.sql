-- Services may enqueue events without gaining access to the admin-only outbox.
CREATE FUNCTION market_private.emit_event(event_key text,kind text,entity uuid,payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT market_private.payment_worker() AND NOT EXISTS(SELECT 1 FROM market.profiles WHERE id=market_private.user_id() AND status='active') THEN
   RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501';
 END IF;
 INSERT INTO market.domain_events(event_key,kind,entity_id,payload) VALUES(event_key,kind,entity,payload)
   ON CONFLICT ON CONSTRAINT domain_events_event_key_key DO NOTHING;
END $$;
CREATE FUNCTION market_private.reconcile_payment(checkout uuid,reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT market_private.checkout_access(checkout) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 INSERT INTO market.payment_reconciliations(checkout_id,reason) VALUES(checkout,reason)
   ON CONFLICT ON CONSTRAINT payment_reconciliations_checkout_id_reason_key DO NOTHING;
END $$;
REVOKE INSERT ON market.domain_events,market.payment_reconciliations FROM pt_market_app;
CREATE OR REPLACE FUNCTION market_private.rfq_access(rfq uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM market.rfqs WHERE id=rfq AND
  (market_private.is_member(buyer_id) OR (state<>'draft' AND market_private.is_member(supplier_id)) OR market_private.is_admin()));
$$;
CREATE FUNCTION market_private.protect_commercial_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE field text;
BEGIN
 FOREACH field IN ARRAY ARRAY['buyer_id','supplier_id','acceptance_id','checkout_id','initiated_by','snapshot','address_snapshot','expires_at'] LOOP
   IF to_jsonb(OLD)->field IS DISTINCT FROM to_jsonb(NEW)->field THEN
     RAISE EXCEPTION 'Commercial identity and snapshots are immutable' USING ERRCODE='23514';
   END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER checkout_snapshot_immutable BEFORE UPDATE ON market.checkouts
FOR EACH ROW EXECUTE FUNCTION market_private.protect_commercial_snapshot();
CREATE TRIGGER order_snapshot_immutable BEFORE UPDATE ON market.orders
FOR EACH ROW EXECUTE FUNCTION market_private.protect_commercial_snapshot();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA market_private FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA market_private TO pt_market_app;
