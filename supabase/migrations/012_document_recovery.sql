CREATE OR REPLACE FUNCTION market_private.document_missing(doc uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM market.documents WHERE id=doc AND market_private.checkout_access(checkout_id)) THEN
  RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501';
 END IF;
 UPDATE market.documents SET state='failed',error_code='FILE_UNAVAILABLE' WHERE id=doc AND state IN ('generated','superseded');
END $$;
REVOKE ALL ON FUNCTION market_private.document_missing(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION market_private.document_missing(uuid) TO pt_market_app;
