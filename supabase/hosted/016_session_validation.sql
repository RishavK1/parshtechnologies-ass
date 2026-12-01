-- Return only the current actor's session validity, never Auth session records.
CREATE FUNCTION market_private.active_auth_session(session uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id=session AND s.user_id=market_private.user_id()
      AND (s.not_after IS NULL OR s.not_after>now())
  );
$$;
REVOKE ALL ON FUNCTION market_private.active_auth_session(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION market_private.active_auth_session(uuid) TO pt_market_app;
