-- Durable external side-effect boundaries. Keep local test mode compatible.
ALTER TABLE market.payment_attempts ADD COLUMN provider_creation_started_at timestamptz;
ALTER TABLE market.notification_outbox DROP CONSTRAINT notification_outbox_state_check;
ALTER TABLE market.notification_outbox ADD CONSTRAINT notification_outbox_state_check
  CHECK(state IN ('pending','recorded','failed','accepted','uncertain'));
CREATE TABLE market.notification_deliveries (
  notification_id uuid NOT NULL REFERENCES market.notification_outbox(id),
  user_id uuid NOT NULL REFERENCES market.profiles(id),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','accepted','failed','uncertain')),
  message_id text NOT NULL,
  accepted_at timestamptz,
  PRIMARY KEY(notification_id,user_id)
);
ALTER TABLE market.notification_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON market.notification_deliveries FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON market.notification_deliveries TO pt_market_app;
CREATE POLICY service_access ON market.notification_deliveries FOR ALL
  USING(market_private.background_worker() OR market_private.is_admin())
  WITH CHECK(market_private.background_worker() OR market_private.is_admin());
