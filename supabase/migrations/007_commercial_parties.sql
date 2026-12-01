-- Freeze the business/tax identities used by later PDFs; do not look them up
-- from mutable company records when rendering an old order.
CREATE FUNCTION market_private.commercial_parties(buyer uuid,supplier uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b market.companies; s market.companies;
BEGIN
 IF NOT (market_private.is_member(buyer) OR market_private.is_admin() OR
   (market_private.is_member(supplier) AND EXISTS(
     SELECT 1 FROM market.rfqs WHERE buyer_id=buyer AND supplier_id=supplier AND state<>'draft'))) THEN
   RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501';
 END IF;
 SELECT * INTO b FROM market.companies WHERE id=buyer AND kind='buyer';
 SELECT * INTO s FROM market.companies WHERE id=supplier AND kind='supplier';
 IF b.id IS NULL OR s.id IS NULL THEN RAISE EXCEPTION 'Invalid commercial parties' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object(
   'buyer_business',jsonb_build_object('id',b.id,'name',b.name,'tax_id',b.tax_id,'tax_display',b.tax_display),
   'supplier_business',jsonb_build_object('id',s.id,'name',s.name,'tax_id',s.tax_id));
END $$;
CREATE FUNCTION market_private.locked_business_ready(buyer uuid,supplier uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT market_private.commercial_access(buyer,supplier) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM market.companies WHERE id IN (buyer,supplier) ORDER BY id FOR SHARE;
 RETURN market_private.business_ready(buyer) AND market_private.business_ready(supplier);
END $$;
REVOKE ALL ON FUNCTION market_private.commercial_parties(uuid,uuid),market_private.locked_business_ready(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION market_private.commercial_parties(uuid,uuid),market_private.locked_business_ready(uuid,uuid) TO pt_market_app;
CREATE INDEX saved_lists_buyer_idx ON market.saved_lists(buyer_id,created_at,id);
CREATE INDEX rfq_messages_thread_idx ON market.rfq_messages(rfq_id,created_at,id);
CREATE INDEX order_events_order_idx ON market.order_status_events(order_id,created_at,id);
CREATE INDEX disputes_order_idx ON market.disputes(order_id,state);
CREATE INDEX order_items_order_idx ON market.order_items(order_id);
