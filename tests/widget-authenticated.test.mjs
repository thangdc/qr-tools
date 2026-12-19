import test from "node:test";
import assert from "node:assert/strict";
import { createQrToolsClient, QrToolsApiError } from "../packages/sdk/src/index.ts";
import { qrPayloadEncoder } from "../packages/qr-engine/src/index.ts";
import { resolveConfig, resolveWidgetMode, authenticatedBaseUrl } from "../packages/widget/src/widget/WidgetConfig.ts";
import { createEquipmentRuntime } from "../packages/widget/src/workflows/equipment-maintenance/authenticatedRuntime.ts";

const config = { apiKey: "fixture-key", baseUrl: "https://fixture.invalid" };
const identity = { workflowId: "equipment-maintenance", version: 1, recordId: "fixture" };
const payload = qrPayloadEncoder.encode(identity);
const record = { workflowId: identity.workflowId, workflowVersion: 1, recordId: "fixture", data: { assetName: "Fixture" } };
const response = { identity, record, actions: [{ type: "view", data: { recordId: "fixture" } }] };
const blocked = () => { throw new Error("Unexpected network request"); };

test("default local and explicit local never initialize authenticated transport", () => {
  assert.equal(resolveWidgetMode({}), "local");
  assert.equal(createEquipmentRuntime({}, blocked), null);
  assert.equal(createEquipmentRuntime({ ...config, mode: "local" }, blocked), null);
});
test("script and element settings resolve authenticated mode; empty element key cannot cancel script key", () => {
  const resolved = resolveConfig({ dataset: { apiKey: "" } }, config);
  assert.equal(resolveWidgetMode(resolved), "authenticated");
  assert.equal(resolved.apiKey, config.apiKey);
  assert.equal(resolveWidgetMode(resolveConfig({ dataset: { mode: "local" } }, config)), "local");
});
test("authenticated missing or blank key and invalid mode fail closed", () => {
  for (const cfg of [{ mode: "authenticated" }, { apiKey: " " }, { mode: "typo" }]) {
    assert.throws(() => createEquipmentRuntime(cfg, blocked));
  }
});
test("authenticated base URL rejects credentials, insecure remote, paths and query", () => {
  for (const baseUrl of ["http://fixture.invalid", "https://user:pass@fixture.invalid", "https://fixture.invalid/path",
    "https://fixture.invalid?key=secret", "https://fixture.invalid/#fragment", "javascript:alert(1)"]) {
    assert.throws(() => createEquipmentRuntime({ ...config, baseUrl }, blocked));
  }
  assert.equal(authenticatedBaseUrl({ baseUrl: "http://127.0.0.1:3000" }), "http://127.0.0.1:3000");
});
test("authenticated lookup makes exactly one Bearer request, no action or implicit retry", async () => {
  const calls = [];
  const scan = createEquipmentRuntime(config, async (url, init) => { calls.push({ url, init }); return Response.json(response); });
  assert.deepEqual(await scan(payload), record);
  assert.equal(calls.length, 1);
  const [{ url, init }] = calls;
  assert.equal(url, "https://fixture.invalid/v1/scan");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer fixture-key");
  assert.equal(init.redirect, "error");
  assert.equal(init.credentials, "omit");
  assert.deepEqual(JSON.parse(init.body), { payload });
});
test("malformed and incorrect workflow QR never call API", async () => {
  const scan = createEquipmentRuntime(config, blocked);
  await assert.rejects(scan("invalid"), /prefix/i);
  await assert.rejects(scan(qrPayloadEncoder.encode({ ...identity, workflowId: "other" })), /workflow/);
});
test("missing API record is not recovered from local storage", async () => {
  globalThis.sessionStorage = { getItem: blocked, setItem: blocked };
  try {
    const scan = createEquipmentRuntime(config, async () => Response.json({ ...response, record: null, actions: [] }));
    assert.equal(await scan(payload), null);
  } finally { delete globalThis.sessionStorage; }
});
test("mismatching returned record and malformed success response are rejected", async () => {
  for (const result of [{ ...response, record: { ...record, recordId: "wrong" } }, { ...response, identity: { ...identity, version: 2 } }, {}]) {
    const scan = createEquipmentRuntime(config, async () => Response.json(result));
    await assert.rejects(scan(payload), /khớp/);
  }
});
test("403 propagated; no local fallback or retry", async () => {
  let count = 0;
  const scan = createEquipmentRuntime(config, async () => { count++; return Response.json({ detail: "Origin is not allowed for this API key." }, { status: 403 }); });
  await assert.rejects(scan(payload), error => error.status === 403 && error.code === "FORBIDDEN");
  assert.equal(count, 1);
});
test("429 preserves quota type, reset and Retry-After and blocks further calls", async () => {
  let count = 0;
  const reset = "2026-12-20T00:00:00Z";
  const scan = createEquipmentRuntime(config, async () => {
    count++; return Response.json({ detail: { message: "API request limit exceeded.", limit_type: "daily", reset_at: reset } },
      { status: 429, headers: { "Retry-After": "60" } });
  });
  await assert.rejects(scan(payload), error => error instanceof QrToolsApiError &&
    error.code === "RATE_LIMITED" && error.message === "API request limit exceeded." &&
    error.limitType === "daily" && error.resetAt === reset && error.retryAfter === "60");
  await assert.rejects(scan(payload), /Quota/);
  assert.equal(count, 1);
});
test("overlapping scans are rejected before any second request", async () => {
  let finish;
  const scan = createEquipmentRuntime(config, () => new Promise(resolve => { finish = resolve; }));
  const pending = scan(payload);
  await assert.rejects(scan(payload), /Đang tra cứu/);
  finish(Response.json(response));
  assert.deepEqual(await pending, record);
});
test("SDK preserves legacy structured error and FastAPI string detail", async () => {
  for (const [body, status, code, message] of [
    [{ error: { code: "LEGACY", message: "Legacy error" } }, 400, "LEGACY", "Legacy error"],
    [{ detail: "Invalid API key." }, 401, "UNAUTHORIZED", "Invalid API key."],
    [{ detail: [{ loc: ["body"], msg: "required" }] }, 422, "VALIDATION_ERROR", "The API request failed."],
  ]) {
    const c = createQrToolsClient({ ...config, fetch: async () => Response.json(body, { status }) });
    await assert.rejects(c.scan({ payload }), error => error.status === status && error.code === code && error.message === message);
  }
});
test("SDK handles non-JSON error response and malformed successful JSON", async () => {
  for (const [status, code] of [[502, "API_REQUEST_FAILED"], [200, "INVALID_RESPONSE"]]) {
    const c = createQrToolsClient({ ...config, fetch: async () => new Response("not JSON", { status }) });
    await assert.rejects(c.scan({ payload }), error => error.status === status && error.code === code);
  }
});
test("SDK explicit action uses original scan payload and Bearer", async () => {
  const c = createQrToolsClient({ ...config, fetch: async (url, init) => {
    assert.equal(url, "https://fixture.invalid/v1/actions/execute");
    assert.equal(init.headers.Authorization, "Bearer fixture-key");
    assert.deepEqual(JSON.parse(init.body), { scan_payload: payload, action: response.actions[0] });
    return Response.json({ success: true });
  } });
  assert.equal((await c.executeAction({ scan_payload: payload, action: response.actions[0] })).success, true);
});
