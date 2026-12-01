-- A removed creator is not a permanent company member. Suspended members may
-- inspect their company identity/status, but business tables still require active membership.
CREATE FUNCTION market_private.can_see_company(company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.memberships m JOIN market.profiles p ON p.id=m.user_id
    WHERE m.company_id=company AND m.user_id=market_private.user_id() AND p.status='active');
$$;
CREATE FUNCTION market_private.unassigned_creator(company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM market.companies c WHERE c.id=company AND c.created_by=market_private.user_id()
    AND NOT EXISTS(SELECT 1 FROM market.memberships m WHERE m.company_id=c.id));
$$;
REVOKE ALL ON FUNCTION market_private.can_see_company(uuid),market_private.unassigned_creator(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION market_private.can_see_company(uuid),market_private.unassigned_creator(uuid) TO pt_market_app;
DROP POLICY company_read ON market.companies;
CREATE POLICY company_read ON market.companies FOR SELECT USING
  (market_private.can_see_company(id) OR market_private.is_admin() OR market_private.unassigned_creator(id));
DROP POLICY member_read ON market.memberships;
CREATE POLICY member_read ON market.memberships FOR SELECT USING
  (market_private.can_see_company(company_id) OR market_private.is_admin());
-- Initial-owner bootstrap is allowed only before the first membership exists.
DROP POLICY member_insert ON market.memberships;
CREATE POLICY member_insert ON market.memberships FOR INSERT WITH CHECK
  (market_private.is_member(company_id,true) OR market_private.is_admin()
   OR (market_private.unassigned_creator(company_id) AND user_id=market_private.user_id() AND role='owner'));
