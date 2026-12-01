-- Hosted-only bootstrap: apply after migrations 001–013 in a new Supabase project.
-- Browser clients never receive access to market or market_private.
CREATE FUNCTION market_private.create_auth_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO market.profiles(id,display_name)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(left(btrim(NEW.raw_user_meta_data->>'display_name'),160),''),
      NULLIF(left(btrim(NEW.raw_user_meta_data->>'full_name'),160),''),'New member')
  );
  -- Never trust user metadata for administrator status or company membership.
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION market_private.create_auth_profile() FROM PUBLIC;
CREATE TRIGGER pt_market_auth_profile AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION market_private.create_auth_profile();

-- Only server-authorised operations may access these buckets; no browser policies.
INSERT INTO storage.buckets(id,name,public,file_size_limit)
VALUES ('pt-market-files','pt-market-files',false,10485760);
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('pt-market-documents','pt-market-documents',false,10485760,ARRAY['application/pdf']);
