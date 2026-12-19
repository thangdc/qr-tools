export type WidgetTheme = "light" | "dark" | "auto";

export type WidgetMode = "local" | "authenticated";

export interface QrToolsWidgetConfig {
  apiKey?: string;
  mode?: WidgetMode;
  baseUrl?: string;
  workflowId?: string;
  theme?: WidgetTheme;
  initialData?: unknown[];
}

export const DEFAULT_BASE_URL = "https://api.thangdc.com";

export function resolveConfig(
  element: HTMLElement,
  config?: QrToolsWidgetConfig,
): QrToolsWidgetConfig {
  const d = element.dataset;
  return {
    apiKey: d.apiKey || config?.apiKey || "",
    mode: (d.mode ?? config?.mode) as WidgetMode | undefined,
    baseUrl: d.baseUrl || config?.baseUrl || DEFAULT_BASE_URL,
    workflowId: d.workflow || d.workflowId || config?.workflowId || "equipment-maintenance",
    theme: (d.theme as WidgetTheme) || config?.theme || "auto",
    initialData: config?.initialData,
  };
}


/** No silent fallback from authenticated mode to the local workflow. */
export function resolveWidgetMode(config: QrToolsWidgetConfig): WidgetMode {
  const mode = config.mode ?? (config.apiKey ? "authenticated" : "local");
  if (mode !== "local" && mode !== "authenticated") throw new Error("Invalid widget mode.");
  if (mode === "authenticated" && !config.apiKey?.trim()) throw new Error("Authenticated mode requires a scoped API key.");
  return mode;
}

export function authenticatedBaseUrl(config: QrToolsWidgetConfig): string {
  const url = new URL(config.baseUrl ?? DEFAULT_BASE_URL);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
      || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Authenticated mode requires an HTTPS API origin (HTTP loopback only for development).");
  }
  return url.origin;
}
