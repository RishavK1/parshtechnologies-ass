-- Managed Supabase extensions: no local packages, external installers or OS commands.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE TABLE market_private.worker_schedule (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  endpoint text NOT NULL CHECK(endpoint ~ '^https://[a-z0-9-]+\.vercel\.app/api/v1/internal/jobs/run$'),
  enabled boolean NOT NULL DEFAULT false
);
REVOKE ALL ON market_private.worker_schedule FROM PUBLIC,anon,authenticated,pt_market_app;
ALTER TABLE market_private.worker_schedule ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION market_private.invoke_scheduled_worker() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target text; worker_secret text; request_id bigint;
BEGIN
  SELECT endpoint INTO target FROM market_private.worker_schedule WHERE singleton AND enabled;
  IF target IS NULL THEN RETURN NULL; END IF;
  SELECT decrypted_secret INTO worker_secret FROM vault.decrypted_secrets WHERE name='pt_market_worker_secret';
  IF worker_secret IS NULL OR length(worker_secret)<32 THEN
    RAISE EXCEPTION 'Worker secret missing';
  END IF;
  SELECT net.http_post(url:=target,
    headers:=jsonb_build_object('Content-Type','application/json','x-worker-secret',worker_secret),
    body:='{"limit":5}'::jsonb,timeout_milliseconds:=55000) INTO request_id;
  RETURN request_id;
END $$;
REVOKE ALL ON FUNCTION market_private.invoke_scheduled_worker() FROM PUBLIC,anon,authenticated,pt_market_app;
SELECT cron.schedule('pt-market-worker','*/5 * * * *','SELECT market_private.invoke_scheduled_worker()');
-- Keep only our scheduler's old run logs; never touch another project's data.
SELECT cron.schedule('pt-market-worker-log-cleanup','17 3 * * *',
  $$DELETE FROM cron.job_run_details WHERE end_time<now()-interval '7 days'
    AND jobid IN (SELECT jobid FROM cron.job WHERE jobname IN ('pt-market-worker','pt-market-worker-log-cleanup'))$$);
