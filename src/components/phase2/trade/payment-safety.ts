export type FundingRead = {
  state: string;
  funding: string;
  transfer_reference?: string | null;
  payment_state?: string | null;
  payment?: { state: string } | null;
};

/** An unknown existing attempt must be reconciled, not converted into another payment. */
export function canOpenGateway(row: FundingRead) {
  if (row.state !== "pending" || row.funding !== "none" || row.transfer_reference) return false;
  if (row.payment_state != null && row.payment != null && row.payment_state !== row.payment.state) return false;
  const state = row.payment_state ?? row.payment?.state;
  const hasAttempt = row.payment != null || row.payment_state != null;
  return !hasAttempt || state === "failed";
}

export function isRazorpayTestIntent(intent: {
  mode?: string; key_id?: string; provider_order_id?: string; currency?: string;
}) {
  return intent.mode === "razorpay" &&
    /^rzp_test_[A-Za-z0-9]+$/.test(intent.key_id ?? "") &&
    /^order_[A-Za-z0-9]+$/.test(intent.provider_order_id ?? "") &&
    intent.currency === "INR";
}
