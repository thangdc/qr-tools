// Only accept unambiguous instants. Provider send time is an upper bound,
// NOT the actual transaction date; do not guess timezone from a naive date.
export function paymentEvidence(transactionDate: unknown, noticeTimestamp?: unknown) {
  if (typeof transactionDate === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(transactionDate);
    if (m) {
      const [y, mo, day, h, mi, sec] = m.slice(1, 7).map(Number);
      const offset = m[7] === 'Z' ? [0, 0] : m[7].slice(1).split(':').map(Number);
      const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const ms = Date.parse(transactionDate.replace(' ', 'T'));
      if (y >= 2000 && mo >= 1 && mo <= 12 && day >= 1 && day <= days &&
        h < 24 && mi < 60 && sec < 60 && offset[0] <= 14 && offset[1] < 60 &&
        !(offset[0] === 14 && offset[1] !== 0) && Number.isFinite(ms)) {
        return { at: new Date(ms).toISOString(), kind: 'transaction_date' };
      }
    }
  }
  if ((typeof noticeTimestamp === 'number' || (typeof noticeTimestamp === 'string' && /^\d+$/.test(noticeTimestamp)))) {
    const seconds = Number(noticeTimestamp);
    if (Number.isSafeInteger(seconds) && seconds >= 946684800 && seconds < 4102444800) {
      return { at: new Date(seconds * 1000).toISOString(), kind: 'notification_bound' };
    }
  }
  return { at: null, kind: 'none' };
}

export async function completeVerifiedQrPayment(
  admin: { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> },
  payment: { orderCode: string; transactionId: string; amount: number; currency: string | null;
    provider: 'sepay_gateway' | 'sepay'; method: string; reference: string;
    transactionDate?: unknown; noticeTimestamp?: unknown }
) {
  const evidence = paymentEvidence(payment.transactionDate, payment.noticeTimestamp);
  const { data, error } = await admin.rpc('complete_verified_qr_tools_payment', {
    p_order_code: payment.orderCode,
    p_transaction_id: payment.transactionId,
    p_transaction_amount: payment.amount,
    p_currency: payment.currency,
    p_provider: payment.provider,
    p_payment_method: payment.method,
    p_payment_reference: payment.reference,
    p_payment_evidence_at: evidence.at,
    p_evidence_kind: evidence.kind,
  });
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
  if (error || !row || (row.outcome !== 'fulfilled' && row.outcome !== 'review_required')) return null;
  return { outcome: row.outcome as 'fulfilled' | 'review_required', reason: String(row.reason ?? '') };
}
