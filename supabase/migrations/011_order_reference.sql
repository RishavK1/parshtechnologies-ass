-- Reserve the future order identity at checkout so a prepayment proforma can
-- already use the required OrderID filename/directory without creating a PO.
ALTER TABLE market.checkouts ADD COLUMN order_reference uuid;
UPDATE market.checkouts c SET order_reference=COALESCE((SELECT o.id FROM market.orders o WHERE o.checkout_id=c.id),gen_random_uuid());
ALTER TABLE market.checkouts ALTER COLUMN order_reference SET NOT NULL;
ALTER TABLE market.checkouts ALTER COLUMN order_reference SET DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX checkout_order_reference_unique ON market.checkouts(order_reference);
CREATE FUNCTION market_private.protect_order_reference() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.order_reference IS DISTINCT FROM NEW.order_reference THEN
   RAISE EXCEPTION 'Order reference is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER checkout_reference_immutable BEFORE UPDATE ON market.checkouts FOR EACH ROW EXECUTE FUNCTION market_private.protect_order_reference();
REVOKE ALL ON FUNCTION market_private.protect_order_reference() FROM PUBLIC;
