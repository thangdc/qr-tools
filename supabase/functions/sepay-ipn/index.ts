import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { dispatchLicenseEmail } from "../_shared/dispatch-license-email.ts";
function json(data:Record<string,unknown>,status=200){return Response.json(data,{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}})}
Deno.serve(async req=>{if(req.method!=="POST")return json({success:false,message:"Method Not Allowed."},405);const secret=Deno.env.get("SEPAY_SECRET_KEY")||"";if(!secret||req.headers.get("X-Secret-Key")!==secret)return json({success:false,message:"Unauthorized."},401);const url=Deno.env.get("SUPABASE_URL")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";if(!url||!service){console.error("Supabase service credentials are not configured.");return json({success:false,message:"Server configuration error."},500)}const admin=createClient(url,service,{auth:{autoRefreshToken:false,persistSession:false}});const data=await req.json().catch(()=>null) as Record<string,any>|null;if(!data)return json({success:false,message:"Invalid JSON."},400);if(data.notification_type!=="ORDER_PAID")return json({success:true});const order=data.order||{},tx=data.transaction||{},code=String(order.order_invoice_number||"").trim().toUpperCase(),transactionId=String(tx.transaction_id||tx.id||"").trim(),amount=Math.round(Number(tx.transaction_amount||order.order_amount||0));if(!code||!transactionId||!Number.isFinite(amount)||amount<=0)return json({success:false,message:"Invalid payment payload."},400);
const {data:orderRow,error:lookupError}=await admin.from("orders").select("order_code,product_code,status").eq("order_code",code).maybeSingle();if(lookupError){console.error("Payment order lookup failed",lookupError);return json({success:false,message:"Order lookup failed."},500)}if(!orderRow)return json({success:false,message:"Order not found."},404);if(orderRow.product_code==="qr-tools-api-credits"){const {data:completed,error}=await admin.rpc("complete_api_credit_order",{p_order_code:code,p_transaction_id:transactionId,p_transaction_amount:amount,p_payment_reference:String(tx.transaction_id||tx.id||"")});if(error){console.error("API credit order completion failed",{code,transactionId,message:error.message,codeName:error.code});return json({success:false,message:"API credit order completion failed."},500)}return json({success:true,completed:completed??[]})}const {data:completed,error}=await admin.rpc("complete_qr_tools_order",{p_order_code:code,p_transaction_id:transactionId,p_transaction_amount:amount,p_payment_method:String(tx.payment_method||"sepay_gateway"),p_payment_reference:String(tx.transaction_id||tx.id||"")});if(error){console.error("Order completion failed",{code,transactionId,message:error.message,codeName:error.code});return json({success:false,message:"Order completion failed."},500)}if(orderRow.product_code==="vietsoft-qr") {
  await dispatchLicenseEmail(code, {
    getEnv: (name) => Deno.env.get(name),
    request: fetch,
    recordFailure: async (failure) => {
      const { error } = await admin.from("orders").update({
        license_email_error: failure, updated_at: new Date().toISOString(),
      }).eq("order_code", code).eq("status", "paid").eq("product_code", "vietsoft-qr")
        .is("license_email_sent_at", null).is("license_email_error", null);
      if (error) throw new Error("Email dispatch tracking failed");
    },
  });
}
return json({success:true,completed:completed??[]})});
