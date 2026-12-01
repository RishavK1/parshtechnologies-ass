-- A dual-role user may browse public products only in an explicitly selected
-- buyer workspace. The setting is not authority: recheck live membership/status
-- in the database on every statement, including dependent tier/file/stock reads.
CREATE FUNCTION market_private.buyer_catalogue_context() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.companies c
    WHERE c.id=nullif(current_setting('request.buyer_company_id',true),'')::uuid
      AND c.kind='buyer' AND market_private.is_member(c.id));
$$;
REVOKE ALL ON FUNCTION market_private.buyer_catalogue_context() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION market_private.buyer_catalogue_context() TO pt_market_app;

CREATE OR REPLACE FUNCTION market_private.public_product(product uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.products p JOIN market.categories c ON c.id=p.category_id
    WHERE p.id=product AND p.state='published' AND c.active AND market_private.supplier_live(p.supplier_id)
      AND (NOT market_private.supplier_actor() OR (SELECT market_private.buyer_catalogue_context())));
$$;
