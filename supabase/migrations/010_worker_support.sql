CREATE TABLE market.event_failures (
 event_id uuid PRIMARY KEY REFERENCES market.domain_events(id),
 error_code text NOT NULL,
 attempts integer NOT NULL DEFAULT 1
);
ALTER TABLE market.event_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON market.event_failures FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON market.event_failures TO pt_market_app;
CREATE POLICY service_access ON market.event_failures FOR ALL USING(market_private.is_admin() OR market_private.background_worker())
 WITH CHECK(market_private.is_admin() OR market_private.background_worker());
-- Skip repeatedly poisoned events; expose them in admin operational diagnostics.
CREATE POLICY background_checkouts_update ON market.checkouts FOR UPDATE USING(market_private.background_worker());
CREATE POLICY background_order_read ON market.orders FOR SELECT USING(market_private.background_worker());
CREATE POLICY background_acceptance_read ON market.commercial_acceptances FOR SELECT USING(market_private.background_worker());
CREATE POLICY background_events_update ON market.background_jobs FOR UPDATE USING(market_private.background_worker());
CREATE POLICY document_job_insert ON market.background_jobs FOR INSERT WITH CHECK(
 kind='document' AND EXISTS(SELECT 1 FROM market.documents d WHERE d.id=entity_id AND market_private.checkout_access(d.checkout_id)));
