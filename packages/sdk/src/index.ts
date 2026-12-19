export interface QrIdentity {
  version: number;
  workflowId: string;
  recordId: string;
}

export interface ScanAction {
  type: string;
  data?: Record<string, unknown>;
}

export interface WorkflowRecord {
  workflowId: string;
  workflowVersion: number;
  recordId: string;
  data: Record<string, unknown>;
}

export interface QrToolsClientOptions {
  /** Public API origin, for example https://api.example.com. */
  baseUrl: string;
  /** Scoped API key. Do not use privileged secrets in browser code. */
  apiKey?: string;
  /** Optional fetch implementation for tests or custom runtimes. */
  fetch?: typeof globalThis.fetch;
}

export interface ScanRequest {
  payload: string;
}

export interface ScanResponse {
  identity: QrIdentity;
  record: WorkflowRecord | null;
  actions: ScanAction[];
}

export interface ExecuteActionRequest {
  scan_payload: string;
  action: ScanAction;
}

export interface ExecuteActionResponse {
  success: true;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

export class QrToolsApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly limitType?: string;
  readonly resetAt?: string;
  readonly retryAfter?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    metadata?: { limitType?: string; resetAt?: string; retryAfter?: string },
  ) {
    super(message);
    this.name = "QrToolsApiError";
    this.status = status;
    this.code = code;
    this.limitType = metadata?.limitType;
    this.resetAt = metadata?.resetAt;
    this.retryAfter = metadata?.retryAfter;
  }
}

export interface QrToolsClient {
  scan(request: ScanRequest): Promise<ScanResponse>;
  executeAction(
    request: ExecuteActionRequest,
  ): Promise<ExecuteActionResponse>;
}

function normalizeBaseUrl(baseUrl: string): string {
  const normalized = baseUrl.trim().replace(/\/+$/, "");

  if (!normalized) {
    throw new Error("QrToolsClient baseUrl is required.");
  }

  return normalized;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

async function parseResponse<T>(response: Response): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (response.ok) {
      throw new QrToolsApiError(response.status, "INVALID_RESPONSE", "The API returned invalid JSON.");
    }
  }

  if (!response.ok) {
    const payload = asObject(body);
    const legacy = asObject(payload.error);
    const detail = asObject(payload.detail);
    const codes: Record<number, string> = {
      400: "BAD_REQUEST", 401: "UNAUTHORIZED", 403: "FORBIDDEN",
      404: "NOT_FOUND", 409: "CONFLICT", 422: "VALIDATION_ERROR",
      429: "RATE_LIMITED",
    };
    throw new QrToolsApiError(
      response.status,
      asString(legacy.code) ?? asString(detail.code) ?? codes[response.status] ?? "API_REQUEST_FAILED",
      asString(legacy.message) ?? asString(detail.message) ?? asString(payload.detail) ?? "The API request failed.",
      {
        limitType: asString(detail.limit_type),
        resetAt: asString(detail.reset_at),
        retryAfter: response.headers.get("Retry-After") ?? undefined,
      },
    );
  }

  return body as T;
}

export function createQrToolsClient(
  options: QrToolsClientOptions,
): QrToolsClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetch ?? globalThis.fetch;

  if (!fetchImpl) {
    throw new Error("A fetch implementation is required.");
  }

  async function post<TRequest, TResponse>(
    path: string,
    request: TRequest,
  ): Promise<TResponse> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (options.apiKey) {
      headers.Authorization = `Bearer ${options.apiKey}`;
    }

    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      headers,
      body: JSON.stringify(request),
    });

    return parseResponse<TResponse>(response);
  }

  return {
    scan(request) {
      return post<ScanRequest, ScanResponse>(
        "/v1/scan",
        request,
      );
    },

    executeAction(request) {
      return post<ExecuteActionRequest, ExecuteActionResponse>(
        "/v1/actions/execute",
        request,
      );
    },
  };
}

