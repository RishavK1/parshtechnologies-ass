-- Browser credentials stay encrypted on the server. The cookie contains only a
-- random capability whose hash is indexed here. This schema is not Data API exposed.
CREATE TABLE market_private.browser_sessions (
  token_hash text PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid NOT NULL REFERENCES market.profiles(id),
  encrypted_tokens text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX browser_sessions_expiry_idx ON market_private.browser_sessions(expires_at);
ALTER TABLE market_private.browser_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON market_private.browser_sessions FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON market_private.browser_sessions TO pt_market_app;
CREATE POLICY browser_session_service ON market_private.browser_sessions TO pt_market_app
  USING(market_private.background_worker())
  WITH CHECK(market_private.background_worker());
