// An existing entitlement does not prevent confirming a new paid order.
export function shouldPollCheckout(isOpen: boolean, paymentStarted: boolean, orderCode: string, email: string): boolean {
  return isOpen && paymentStarted && !!orderCode && !!email.trim();
}

export function isConfirmedActivation(result: {
  success: boolean;
  expiresAt?: string;
  activationToken?: string;
}, now = Date.now()): boolean {
  return result.success && !!result.activationToken && Number.isFinite(Date.parse(result.expiresAt || '')) &&
    Date.parse(result.expiresAt || '') > now;
}

export function licenseDaysRemaining(expiresAt: string | null, now = Date.now()): number | null {
  const end = Date.parse(expiresAt || '');
  return Number.isFinite(end) ? Math.max(0, Math.ceil((end - now) / 86400000)) : null;
}
