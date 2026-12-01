-- Draft attachments are editable. Submitted RFQ evidence remains retained.
CREATE POLICY draft_attachment_delete ON market.rfq_files FOR DELETE USING(
 EXISTS(SELECT 1 FROM market.rfqs r WHERE r.id=rfq_id AND r.state='draft' AND market_private.is_member(r.buyer_id))
);
GRANT DELETE ON market.rfq_files TO pt_market_app;
