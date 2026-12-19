import React, { useRef, useState } from "react";
import { useQRScanner } from "../../../../../src/hooks/useQRScanner";
import { QrToolsApiError, type WorkflowRecord } from "../../../../sdk/src/index.ts";
import { createAuthenticatedScanner } from "./authenticatedRuntime.ts";

type Props = { scan: ReturnType<typeof createAuthenticatedScanner> };

export function AuthenticatedEquipmentMaintenance({ scan }: Props) {
  const [payload, setPayload] = useState("");
  const [record, setRecord] = useState<WorkflowRecord | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [quotaBlocked, setQuotaBlocked] = useState(false);
  const pending = useRef(false);
  const updatePayload = (value: string) => {
    if (pending.current) return;
    setPayload(value); setRecord(null); setMessage("");
  };
  const { videoRef, isCameraActive, cameraError, startCamera, stopCamera, scanFile } =
    useQRScanner({ onDecoded: updatePayload, stopAfterDecode: true });

  async function lookup() {
    if (pending.current || quotaBlocked || !payload.trim()) return;
    pending.current = true;
    setBusy(true); setRecord(null); setMessage(""); stopCamera();
    try {
      const result = await scan(payload);
      setRecord(result);
      if (!result) setMessage("Không tìm thấy thiết bị.");
    } catch (error) {
      if (error instanceof QrToolsApiError && error.status === 429) {
        setQuotaBlocked(true);
        setMessage("Đã chạm giới hạn API. Dừng tra cứu; không tự động thử lại." +
          (error.resetAt ? " Reset: " + error.resetAt : ""));
      } else if (error instanceof QrToolsApiError && [401, 403].includes(error.status)) {
        setMessage("Không được phép truy cập. Kiểm tra API key, origin và quyền workflow.");
      } else {
        setMessage("Không thể tra cứu mã QR. Kiểm tra mã, kết nối hoặc cấu hình API.");
      }
    } finally {
      pending.current = false; setBusy(false);
    }
  }

  return <div className="qrw-workflow qrw-workflow--embedded space-y-4" data-mode="authenticated">
    <h1 className="text-xl font-bold">Bảo trì thiết bị — Tra cứu API</h1>
    <p>Đọc dữ liệu từ máy chủ. Bắt buộc xác nhận tra cứu; không hỗ trợ ghi nhận bảo trì qua API hiện tại.</p>
    <div className="qrw-card space-y-3">
      <label>QR payload
        <textarea className="w-full border rounded p-2" value={payload}
          disabled={busy || quotaBlocked} onChange={event => updatePayload(event.target.value)} />
      </label>
      {isCameraActive && <video ref={videoRef} playsInline muted className="w-full" />}
      <button type="button" className="qrw-button qrw-button--secondary p-2" disabled={busy || quotaBlocked}
        onClick={() => isCameraActive ? stopCamera() : void startCamera()}>
        {isCameraActive ? "Dừng camera" : "Quét camera"}
      </button>
      <label>Chọn ảnh QR
        <input type="file" accept="image/*" disabled={busy || quotaBlocked}
          onChange={async event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            updatePayload("");
            try {
              if (!await scanFile(file)) setMessage("Không tìm thấy QR trong ảnh.");
            } catch { setMessage("Không thể đọc ảnh QR."); }
          }} />
      </label>
      {cameraError && <p role="alert">{cameraError}</p>}
      <button type="button" className="qrw-button qrw-button--primary p-2"
        disabled={busy || quotaBlocked || !payload.trim()} onClick={() => void lookup()}>
        {busy ? "Đang tra cứu…" : "Tra cứu (1 API request)"}
      </button>
      {message && <p role="status">{message}</p>}
      {record && <dl className="space-y-2" aria-label="Thông tin thiết bị">
        <dt>Mã thiết bị</dt><dd>{record.recordId}</dd>
        {(["assetName", "location", "maintenanceDate", "maintenanceBy", "maintenanceNote"] as const).map(field =>
          <React.Fragment key={field}>
            <dt>{{ assetName: "Tên thiết bị", location: "Vị trí", maintenanceDate: "Ngày bảo trì",
              maintenanceBy: "Người thực hiện", maintenanceNote: "Ghi chú" }[field]}</dt>
            <dd>{typeof record.data[field] === "string" ? String(record.data[field]) : "—"}</dd>
          </React.Fragment>)}
      </dl>}
    </div>
  </div>;
}
