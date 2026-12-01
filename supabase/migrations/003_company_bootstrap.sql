-- INSERT RETURNING must test the new row directly. A STABLE helper selecting
-- the same inserted row cannot see it until the next SQL command.
CREATE FUNCTION market_private.company_has_members(company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.memberships WHERE company_id=company);
$$;
REVOKE ALL ON FUNCTION market_private.company_has_members(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION market_private.company_has_members(uuid) TO pt_market_app;
DROP POLICY company_read ON market.companies;
CREATE POLICY company_read ON market.companies FOR SELECT USING
  (market_private.can_see_company(id) OR market_private.is_admin()
   OR (created_by=market_private.user_id() AND NOT market_private.company_has_members(id)));
