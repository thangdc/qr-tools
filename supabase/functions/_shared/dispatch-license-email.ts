// Runs only after payment completion. Never let email failure undo a payment.
export async function dispatchLicenseEmail(
  orderCode: string,
  deps: {
    getEnv: (name: string) => string | undefined;
    request: typeof fetch;
    recordFailure: (code: string) => Promise<void>;
  },
): Promise<void> {
  let failure = "EMAIL_DISPATCH_TRANSPORT";
  try {
    const url = deps.getEnv("SUPABASE_URL");
    let key = "";
    try {
      key = JSON.parse(deps.getEnv("SUPABASE_SECRET_KEYS") || "{}").default || "";
    } catch {
      // Malformed configuration is reported without exposing its contents.
    }
    if (!url || !key) {
      failure = "EMAIL_DISPATCH_CONFIG";
    } else {
      const response = await deps.request(url + "/functions/v1/send-license-email", {
        method: "POST",
        headers: { apikey: key, "Content-Type": "application/json" },
        body: JSON.stringify({ orderCode }),
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) return;
      failure = "EMAIL_DISPATCH_HTTP_" + response.status;
    }
  } catch {
    // Do not store or log raw provider responses or exceptions.
  }
  try {
    await deps.recordFailure(failure);
  } catch {
    console.error("License email dispatch tracking failed.");
  }
}
