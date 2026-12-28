import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "npm:@supabase/server@^1";

function json(data: Record<string, unknown>, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function emailOf(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function orderCodeOf(value: unknown) {
  return String(value ?? "").trim().toUpperCase();
}

Deno.serve(
  withSupabase({ auth: ["publishable"] }, async (req, ctx) => {
    if (req.method !== "POST") {
      return json({ success: false, message: "Method Not Allowed." }, 405);
    }

    const body = await req.json().catch(() => ({}));
    const email = emailOf(body.email);
    const orderCode = orderCodeOf(body.orderCode);

    if (!email || !orderCode) {
      return json({ success: false, message: "Email và mã đơn hàng là bắt buộc." }, 400);
    }

    let { data: order, error } = await ctx.supabaseAdmin
      .from("orders")
      .select("order_code,email,status,expires_at,metadata")
      .eq("order_code", orderCode)
      .eq("email", email)
      .maybeSingle();

    if (error) {
      console.error("Order lookup failed:", error);
      return json({ success: false, message: "Không thể kiểm tra đơn hàng." }, 500);
    }

    if (!order) {
      return json({ success: false, message: "Không tìm thấy đơn hàng." }, 404);
    }

    const now = new Date().toISOString();
    if (
      order.status === "pending" &&
      order.expires_at &&
      new Date(order.expires_at).getTime() <= Date.parse(now)
    ) {
      // Return only the row actually changed by the conditional expiry update.
      // A concurrent payment can win the row lock and make the update a no-op.
      const { data: expiredOrder, error: expiryError } = await ctx.supabaseAdmin
        .from("orders")
        .update({ status: "expired", updated_at: now })
        .eq("order_code", orderCode)
        .eq("email", email)
        .eq("status", "pending")
        .lte("expires_at", now)
        .select("order_code,email,status,expires_at,metadata")
        .maybeSingle();

      if (expiryError) {
        console.error("Order expiry update failed:", expiryError);
        return json({ success: false, message: "Không thể kiểm tra đơn hàng." }, 500);
      }

      if (expiredOrder) {
        order = expiredOrder;
      } else {
        // No row changed: use the current authoritative status and metadata,
        // including the license if payment won. Never fabricate "expired".
        const { data: currentOrder, error: refreshError } = await ctx.supabaseAdmin
          .from("orders")
          .select("order_code,email,status,expires_at,metadata")
          .eq("order_code", orderCode)
          .eq("email", email)
          .maybeSingle();

        if (refreshError) {
          console.error("Order refresh failed:", refreshError);
          return json({ success: false, message: "Không thể kiểm tra đơn hàng." }, 500);
        }
        if (!currentOrder) {
          return json({ success: false, message: "Không tìm thấy đơn hàng." }, 404);
        }
        order = currentOrder;
      }
    }

    const status = order.status as "pending" | "paid" | "cancelled" | "expired";

    const metadata =
      order.metadata && typeof order.metadata === "object"
        ? (order.metadata as Record<string, unknown>)
        : {};

    return json({
      success: true,
      status,
      ...(status === "paid" && typeof metadata.licenseKey === "string"
        ? { licenseKey: metadata.licenseKey }
        : {}),
      ...(status === "paid" && typeof metadata.licenseExpiresAt === "string"
        ? { expiresAt: metadata.licenseExpiresAt }
        : {}),
    });
  }),
);
