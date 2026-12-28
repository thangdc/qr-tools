import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "npm:@supabase/server@^1";
import { dispatchLicenseEmail } from "../_shared/dispatch-license-email.ts";
import { completeVerifiedQrPayment } from "../_shared/verified-qr-payment.ts";

function json(data: Record<string, unknown>, status = 200) {
  return Response.json(data, { status, headers: { "Content-Type": "application/json" } });
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a[i] ^ b[i];
  return result === 0;
}

async function verifySignature(body: string, signature: string, timestamp: string, secret: string) {
  const ts = Number(timestamp);
  if (!secret || !signature || !Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ts + "." + body)));
  const expected = "sha256=" + Array.from(digest).map((b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(new TextEncoder().encode(expected), new TextEncoder().encode(signature));
}

Deno.serve(withSupabase({ auth: "none" }, async (req, ctx) => {
  if (req.method !== "POST") return json({ success: false, message: "Method Not Allowed." }, 405);

  const bodyText = await req.text();
  const signature = req.headers.get("X-SePay-Signature") || "";
  const timestamp = req.headers.get("X-SePay-Timestamp") || "";
  const secret = Deno.env.get("SEPAY_WEBHOOK_SECRET") || "";
  if (!(await verifySignature(bodyText, signature, timestamp, secret))) return json({ success: false, message: "Invalid signature." }, 401);

  let data;
  try { data = JSON.parse(bodyText); } catch { return json({success:false,message:"Invalid JSON."},400); }
  if (!data || typeof data !== "object") return json({success:false,message:"Invalid JSON."},400);
  const transactionId = String(data.id ?? "");
  const transferType = String(data.transferType ?? "");
  const amount = Number(data.transferAmount ?? 0);
  const code = String(data.code ?? "").trim().toUpperCase();
  if (!transactionId || transferType !== "in" || !Number.isFinite(amount) || amount <= 0) return json({ success: true });

  const sendLicenseEmail = (orderCode: string) => dispatchLicenseEmail(orderCode, {
    getEnv: (name) => Deno.env.get(name),
    request: fetch,
    recordFailure: async (failure) => {
      const { error } = await ctx.supabaseAdmin.from("orders").update({
        license_email_error: failure, updated_at: new Date().toISOString(),
      }).eq("order_code", orderCode).eq("status", "paid").eq("product_code", "vietsoft-qr")
        .is("license_email_sent_at", null).is("license_email_error", null);
      if (error) throw new Error("Email dispatch tracking failed");
    },
  });

  // QR Pro events use the atomic verified-payment RPC, before the legacy
  // receipt-insert path. This also recovers a replay that previously recorded
  // a transaction without completing its matched order.
  if (code) {
    const { data: matched, error: matchError } = await ctx.supabaseAdmin.from("orders")
      .select("order_code,product_code,status").eq("order_code", code).maybeSingle();
    if (matchError) return json({success:false,message:"Order lookup failed."},500);
    if (matched?.product_code === "vietsoft-qr") {
      if (!Number.isSafeInteger(amount)) return json({success:false,message:"Invalid transfer amount."},400);
      const result = await completeVerifiedQrPayment(ctx.supabaseAdmin,{
        orderCode:code, transactionId, amount,
        currency:typeof data.currency==="string"?data.currency:null,
        provider:"sepay", method:"sepay",reference:String(data.referenceCode??transactionId),
        transactionDate:data.transactionDate,noticeTimestamp:timestamp
      });
      if (!result) return json({success:false,message:"Order completion failed."},500);
      if (result.outcome === "review_required") return json({success:true,reviewRequired:true});
      await sendLicenseEmail(code);
      return json({success:true,completed:true});
    }
  }

  const { data: existing } = await ctx.supabaseAdmin.from("payment_transactions").select("id")
    .eq("provider", "sepay").eq("provider_transaction_id", transactionId).maybeSingle();
  if (existing) {
    if (code) {
      const { data: existingOrder } = await ctx.supabaseAdmin.from("orders")
        .select("order_code,product_code,status").eq("order_code", code).maybeSingle();
      if (existingOrder?.product_code === "qr-tools-api-credits") {
        const { error } = await ctx.supabaseAdmin.rpc("complete_api_credit_order", {
          p_order_code: code,
          p_transaction_id: transactionId,
          p_transaction_amount: amount,
          p_payment_reference: String(data.referenceCode ?? transactionId),
        });
        if (error) {
          console.error("API credit order completion retry failed:", error);
          return json({ success: false, message: "API credit order completion failed." }, 500);
        }
        return json({ success: true });
      }
      if (existingOrder?.product_code === "vietsoft-qr") return json({success:false,message:"Retry matched QR order."},500);
    }
    return json({ success: true });
  }

  const { data: transaction, error: transactionError } = await ctx.supabaseAdmin.from("payment_transactions").insert({
    provider: "sepay", provider_transaction_id: transactionId, order_code: code || "UNMATCHED",
    amount, transfer_type: transferType, content: String(data.content ?? ""), raw_payload: data,
  }).select("id").maybeSingle();

  if (transactionError) {
    const { data: duplicate } = await ctx.supabaseAdmin.from("payment_transactions").select("id")
      .eq("provider", "sepay").eq("provider_transaction_id", transactionId).maybeSingle();
    if (duplicate) {
      // A concurrent/replayed webhook may have inserted the transaction already.
      // Return a retryable error so the sender retries rather than acknowledging a
      // transaction before the matching order has been completed.
      return json({ success: false, message: "Duplicate transaction is being processed; retry shortly." }, 500);
    }
    console.error("Transaction insert failed:", transactionError);
    return json({ success: false, message: "Database error." }, 500);
  }
  if (!transaction || !code) return json({ success: true });

  const { data: order } = await ctx.supabaseAdmin.from("orders")
    .select("id,order_code,product_code,amount,status").eq("order_code", code).maybeSingle();

  if (order?.product_code === "vietsoft-qr") return json({success:false,message:"Retry matched QR order."},500);
  if (!order || order.status !== "pending") {
    if (order?.status === "paid" && order.product_code === "vietsoft-qr") await sendLicenseEmail(code);
    return json({ success: true });
  }

  if (order.product_code === "qr-tools-api-credits") {
    const { data: completed, error: completionError } = await ctx.supabaseAdmin.rpc("complete_api_credit_order", {
      p_order_code: code,
      p_transaction_id: transactionId,
      p_transaction_amount: amount,
      p_payment_reference: String(data.referenceCode ?? transactionId),
    });
    if (completionError) {
      console.error("API credit order completion failed:", completionError);
      return json({ success: false, message: "API credit order completion failed." }, 500);
    }
    return json({ success: true, completed: completed ?? [] });
  }

  return json({success:true});
}));
