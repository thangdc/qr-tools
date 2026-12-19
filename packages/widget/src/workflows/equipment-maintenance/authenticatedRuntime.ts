import { createQrToolsClient, QrToolsApiError, type QrToolsClient, type WorkflowRecord } from "../../../../sdk/src/index.ts";
import { qrPayloadDecoder } from "../../../../qr-engine/src/index.ts";
import { authenticatedBaseUrl, resolveWidgetMode, type QrToolsWidgetConfig } from "../../widget/WidgetConfig.ts";

function matches(identity: { workflowId: string; version: number; recordId: string }, record: WorkflowRecord) {
  return record.workflowId === identity.workflowId &&
    record.workflowVersion === identity.version && record.recordId === identity.recordId;
}

export function createEquipmentRuntime(config: QrToolsWidgetConfig, fetchImpl?: typeof fetch) {
  if (resolveWidgetMode(config) !== "authenticated") return null;
  const client = createQrToolsClient({
    baseUrl: authenticatedBaseUrl(config), apiKey: config.apiKey?.trim(), fetch: fetchImpl,
  });
  return createAuthenticatedScanner(client);
}

export function createAuthenticatedScanner(client: QrToolsClient) {
  let pending = false;
  let quotaBlocked = false;
  return async (payload: string): Promise<WorkflowRecord | null> => {
    if (quotaBlocked) throw new Error("Quota đã hết. Không tự động thử lại.");
    if (pending) throw new Error("Đang tra cứu. Vui lòng chờ.");
    const identity = qrPayloadDecoder.decode(payload.trim());
    if (identity.workflowId !== "equipment-maintenance") throw new Error("QR không thuộc workflow Bảo trì thiết bị.");
    pending = true;
    try {
      const result = await client.scan({ payload: payload.trim() });
      if (!result?.identity || result.identity.workflowId !== identity.workflowId ||
          result.identity.version !== identity.version || result.identity.recordId !== identity.recordId ||
          (result.record !== null && (!result.record || !matches(identity, result.record) ||
           !result.record.data || typeof result.record.data !== "object" || Array.isArray(result.record.data)))) {
        throw new Error("Phản hồi API không khớp với mã QR.");
      }
      return result.record;
    } catch (error) {
      if (error instanceof QrToolsApiError && error.status === 429) quotaBlocked = true;
      throw error;
    } finally {
      pending = false;
    }
  };
}
