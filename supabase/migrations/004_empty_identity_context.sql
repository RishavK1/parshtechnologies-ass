-- PostgreSQL can retain an empty custom-setting value after SET LOCAL resets.
-- Treat it as anonymous instead of trying to parse an empty string as JSON.
CREATE OR REPLACE FUNCTION market_private.user_id() RETURNS uuid LANGUAGE sql STABLE
SET search_path='' AS $$
  SELECT nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub','')::uuid;
$$;
