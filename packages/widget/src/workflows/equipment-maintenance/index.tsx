import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { LanguageProvider } from "../../../../../src/i18n";
import { EquipmentMaintenanceWorkflow } from "../../../../../src/components/EquipmentMaintenanceWorkflow";
import type { QrToolsWidgetConfig } from "../../widget/WidgetConfig";
import { AuthenticatedEquipmentMaintenance } from "./AuthenticatedEquipmentMaintenance";
import { createEquipmentRuntime } from "./authenticatedRuntime";
import type { WorkflowCapabilities } from "../../widget/WorkflowCapabilities";

export const capabilities: WorkflowCapabilities = [
  "qr.generate",
  "qr.customize",
  "qr.download",
  "qr.print",
  "qr.scan.camera",
  "qr.scan.upload",
  "api.scan",
];

const roots = new WeakMap<HTMLElement, Root>();
let mountId = 0;

export function renderEquipmentMaintenance(
  element: HTMLElement,
  config: QrToolsWidgetConfig,
): void {
  let root = roots.get(element);
  if (!root) {
    root = createRoot(element);
    roots.set(element, root);
  }

  let scan: ReturnType<typeof createEquipmentRuntime>;
  try { scan = createEquipmentRuntime(config); }
  catch {
    root.render(<p role="alert">Cấu hình widget không hợp lệ. Kiểm tra chế độ, API key và API origin.</p>);
    return;
  }
  root.render(
    <div className="qr-tools-embedded" key={++mountId}>
      <LanguageProvider>
        {scan ? <AuthenticatedEquipmentMaintenance scan={scan} /> : <EquipmentMaintenanceWorkflow
          onBack={() => undefined}
          commercialMode="embedded"
        />}
      </LanguageProvider>
    </div>,
  );
}

