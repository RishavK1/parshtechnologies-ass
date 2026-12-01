-- Return only active, confirmed company contacts, only to the internal worker.
CREATE FUNCTION market_private.notification_contacts(company uuid)
RETURNS TABLE(user_id uuid,email text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT u.id,u.email::text FROM auth.users u JOIN market.profiles p ON p.id=u.id
 JOIN market.memberships m ON m.user_id=u.id JOIN market.companies c ON c.id=m.company_id
 WHERE market_private.background_worker() AND c.id=company AND c.status='active'
 AND p.status='active' AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
 AND (u.banned_until IS NULL OR u.banned_until<=now());
$$;
REVOKE ALL ON FUNCTION market_private.notification_contacts(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION market_private.notification_contacts(uuid) TO pt_market_app;

-- Shared application limits; no raw access/refresh tokens or passwords are stored.
CREATE TABLE market_private.rate_windows (
 bucket text NOT NULL, window_start bigint NOT NULL, attempts integer NOT NULL,
 PRIMARY KEY(bucket,window_start)
);
REVOKE ALL ON market_private.rate_windows FROM PUBLIC,anon,authenticated,pt_market_app;
ALTER TABLE market_private.rate_windows ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION market_private.take_rate_limit(bucket_key text,maximum integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE window_id bigint; amount integer;
BEGIN
 IF length(bucket_key)>100 OR maximum NOT BETWEEN 1 AND 2000 THEN
  RAISE EXCEPTION 'Invalid limit' USING ERRCODE='22023';
 END IF;
 window_id:=floor(extract(epoch FROM clock_timestamp())/60);
 INSERT INTO market_private.rate_windows(bucket,window_start,attempts)
 VALUES(bucket_key,window_id,1) ON CONFLICT(bucket,window_start) DO UPDATE
 SET attempts=market_private.rate_windows.attempts+1 RETURNING attempts INTO amount;
 DELETE FROM market_private.rate_windows WHERE window_start<window_id-2;
 RETURN amount<=maximum;
END $$;
REVOKE ALL ON FUNCTION market_private.take_rate_limit(text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION market_private.take_rate_limit(text,integer) TO pt_market_app;
