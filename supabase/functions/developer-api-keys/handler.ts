import { revokePreviousKey } from './rotation.ts';

type HandlerDependencies = {
  createClient: (url: string, key: string, options?: unknown) => any;
  getEnv: (name: string) => string | undefined;
};

const allowedCorsOrigins = new Set([
  'https://client.thangdc.com',
  'http://localhost:3000',
  'http://localhost:5173',
]);

function corsHeaders(origin: string | null) {
  const allowOrigin = origin && allowedCorsOrigins.has(origin)
    ? origin
    : 'https://client.thangdc.com';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
    'Content-Type': 'application/json',
  };
}

function jsonResponse(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) });
}

function randomKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return 'qr_live_' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function maskKey(prefix: string): string {
  return prefix + '••••••••';
}

export function createDeveloperApiKeysHandler(deps: HandlerDependencies) {
  return async function handleDeveloperApiKeys(req: Request): Promise<Response> {
    const origin = req.headers.get('origin');
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (!['GET', 'POST'].includes(req.method)) {
      return jsonResponse({ error: 'method_not_allowed' }, 405, origin);
    }

    const authHeader = req.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return jsonResponse({ error: 'unauthorized' }, 401, origin);
    }

    const supabaseUrl = deps.getEnv('SUPABASE_URL');
    const serviceRoleKey = deps.getEnv('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: 'server_not_configured' }, 500, origin);
    }

    const userClient = deps.createClient(
      supabaseUrl,
      deps.getEnv('SUPABASE_ANON_KEY') ?? serviceRoleKey,
      { global: { headers: { Authorization: authHeader } } },
    );
    const adminClient = deps.createClient(supabaseUrl, serviceRoleKey);
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) {
      return jsonResponse({ error: 'unauthorized' }, 401, origin);
    }
    // Ownership is always derived from the verified access token, never from request input.
    const userId = userData.user.id;

    if (req.method === 'GET') {
      const action = new URL(req.url).searchParams.get('action') || 'keys';

      if (action === 'usage') {
        const { data: apiKeys, error: keyError } = await adminClient.from('api_keys')
          .select('id,name,status,rate_limit_per_minute,created_at,last_used_at')
          .eq('user_id', userId).order('created_at', { ascending: false });
        if (keyError) return jsonResponse({ error: 'usage_keys_failed' }, 500, origin);

        const keys = apiKeys ?? [];
        const keyIds = keys.map((key: any) => key.id);
        const now = new Date();
        const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
        const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        const minuteAgo = new Date(now.getTime() - 60 * 1000);

        type UsageLog = { api_key_id: string; endpoint: string; status_code: number; success: boolean; duration_ms: number | null; created_at: string };
        const logs: UsageLog[] = [];
        if (keyIds.length) {
          let from = 0;
          const pageSize = 1000;
          while (true) {
            const { data, error } = await adminClient.from('api_request_logs')
              .select('api_key_id,endpoint,status_code,success,duration_ms,created_at')
              .in('api_key_id', keyIds).gte('created_at', thirtyDaysAgo.toISOString())
              .order('created_at', { ascending: false }).range(from, from + pageSize - 1);
            if (error) return jsonResponse({ error: 'usage_logs_failed' }, 500, origin);
            const page = (data ?? []) as UsageLog[];
            logs.push(...page);
            if (page.length < pageSize) break;
            from += pageSize;
          }
        }

        const count = (items: UsageLog[], predicate: (log: UsageLog) => boolean) =>
          items.reduce((n, log) => n + (predicate(log) ? 1 : 0), 0);
        const aggregate = (items: UsageLog[]) => ({
          requests: items.length,
          successful: count(items, (log) => log.success),
          errors4xx: count(items, (log) => log.status_code >= 400 && log.status_code < 500),
          errors5xx: count(items, (log) => log.status_code >= 500 && log.status_code < 600),
        });

        const endpointMap = new Map<string, UsageLog[]>();
        const statusMap = new Map<number, number>();
        for (const log of logs) {
          const endpointLogs = endpointMap.get(log.endpoint) ?? [];
          endpointLogs.push(log); endpointMap.set(log.endpoint, endpointLogs);
          statusMap.set(log.status_code, (statusMap.get(log.status_code) ?? 0) + 1);
        }
        const endpointUsage = Array.from(endpointMap.entries())
          .map(([endpoint, items]) => ({ endpoint, ...aggregate(items) }))
          .sort((a, b) => b.requests - a.requests);
        const minuteCounts = new Map<string, number>();
        for (const log of logs) {
          if (new Date(log.created_at) >= minuteAgo) {
            minuteCounts.set(log.api_key_id, (minuteCounts.get(log.api_key_id) ?? 0) + 1);
          }
        }
        const keyUsage = keys.map((key: any) => {
          const items = logs.filter((log) => log.api_key_id === key.id);
          return {
            id: key.id, name: key.name, status: key.status, requests: items.length,
            lastUsedAt: key.last_used_at, rateLimitPerMinute: key.rate_limit_per_minute,
            currentMinuteRequests: minuteCounts.get(key.id) ?? 0,
          };
        });
        return jsonResponse({
          summary: {
            today: aggregate(logs.filter((log) => new Date(log.created_at) >= todayStart)),
            last7Days: aggregate(logs.filter((log) => new Date(log.created_at) >= sevenDaysAgo)),
            last30Days: aggregate(logs),
          },
          statusBreakdown: Array.from(statusMap.entries()).sort((a, b) => a[0] - b[0])
            .map(([statusCode, requests]) => ({ statusCode, requests })),
          endpointUsage, keyUsage, latestRequestAt: logs[0]?.created_at ?? null,
        }, 200, origin);
      }

      const { data, error } = await adminClient.from('api_keys')
        .select('id,name,key_prefix,status,rate_limit_per_minute,allowed_origins,daily_request_limit,monthly_request_limit,expires_at,created_at,last_used_at')
        .eq('user_id', userId).order('created_at', { ascending: false });
      if (error) return jsonResponse({ error: 'list_failed' }, 500, origin);
      return jsonResponse({
        keys: (data ?? []).map((key: any) => ({ ...key, key_masked: maskKey(key.key_prefix) })),
      }, 200, origin);
    }

    let body: { action?: string; id?: string; name?: string; allowedOrigins?: unknown; rateLimitPerMinute?: unknown; dailyRequestLimit?: unknown; monthlyRequestLimit?: unknown };
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: 'invalid_json' }, 400, origin);
    }

    if (body.action === 'create') {
      const name = body.name?.trim();
      if (!name || name.length > 100) return jsonResponse({ error: 'invalid_name' }, 400, origin);
      const originsRaw = Array.isArray(body.allowedOrigins) ? body.allowedOrigins : [];
      const allowedOrigins: string[] = [];
      for (const value of originsRaw) {
        if (typeof value !== 'string' || !value.trim()) continue;
        const raw = value.trim();
        try {
          const parsed = new URL(raw);
          const localHttp = parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
          if ((parsed.protocol !== 'https:' && !localHttp) || parsed.origin !== raw.replace(/\/$/, '')) {
            return jsonResponse({ error: 'invalid_origin', message: `Invalid origin: ${raw}` }, 400, origin);
          }
          if (!allowedOrigins.includes(parsed.origin)) allowedOrigins.push(parsed.origin);
        } catch {
          return jsonResponse({ error: 'invalid_origin', message: `Invalid origin: ${raw}` }, 400, origin);
        }
      }
      const rateLimit = Number(body.rateLimitPerMinute ?? 60);
      const dailyLimit = Number(body.dailyRequestLimit ?? 500);
      const monthlyLimit = Number(body.monthlyRequestLimit ?? 10000);
      if (!Number.isInteger(rateLimit) || rateLimit < 1 || rateLimit > 600) return jsonResponse({ error: 'invalid_rate_limit' }, 400, origin);
      if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 10000000) return jsonResponse({ error: 'invalid_daily_limit' }, 400, origin);
      if (!Number.isInteger(monthlyLimit) || monthlyLimit < 1 || monthlyLimit > 100000000) return jsonResponse({ error: 'invalid_monthly_limit' }, 400, origin);
      const key = randomKey();
      const keyHash = await sha256Hex(key);
      const { data, error } = await adminClient.from('api_keys').insert({
        user_id: userId, name, key_prefix: 'qr_live_', key_hash: keyHash, status: 'active',
        rate_limit_per_minute: rateLimit, allowed_origins: allowedOrigins,
        daily_request_limit: dailyLimit, monthly_request_limit: monthlyLimit,
      }).select('id,name,key_prefix,status,rate_limit_per_minute,allowed_origins,daily_request_limit,monthly_request_limit,expires_at,created_at,last_used_at').single();
      if (error) return jsonResponse({ error: 'create_failed' }, 500, origin);
      return jsonResponse({
        key: { ...data, key_masked: maskKey(data.key_prefix), secret: key },
        warning: 'Store this API key now. It will not be shown again.',
      }, 201, origin);
    }

    if (body.action === 'revoke') {
      if (!body.id) return jsonResponse({ error: 'invalid_id' }, 400, origin);
      const { data, error } = await adminClient.from('api_keys').update({ status: 'revoked' })
        .eq('id', body.id).eq('user_id', userId).eq('status', 'active')
        .select('id,name,key_prefix,status,created_at').maybeSingle();
      if (error) return jsonResponse({ error: 'revoke_failed' }, 500, origin);
      if (!data) return jsonResponse({ error: 'not_found' }, 404, origin);
      return jsonResponse({ key: data }, 200, origin);
    }

    if (body.action === 'rotate') {
      if (!body.id) return jsonResponse({ error: 'invalid_id' }, 400, origin);
      const { data: oldKey, error: oldKeyError } = await adminClient.from('api_keys')
        .select('id,name,rate_limit_per_minute,allowed_origins,daily_request_limit,monthly_request_limit,expires_at,status')
        .eq('id', body.id).eq('user_id', userId).eq('status', 'active').maybeSingle();
      if (oldKeyError) return jsonResponse({ error: 'lookup_failed' }, 500, origin);
      if (!oldKey) return jsonResponse({ error: 'not_found' }, 404, origin);

      const key = randomKey();
      const keyHash = await sha256Hex(key);
      const { data: newKey, error: createError } = await adminClient.from('api_keys').insert({
        user_id: userId, name: body.name?.trim() || oldKey.name, key_prefix: 'qr_live_',
        key_hash: keyHash, status: 'active', rate_limit_per_minute: oldKey.rate_limit_per_minute,
        allowed_origins: oldKey.allowed_origins, daily_request_limit: oldKey.daily_request_limit,
        monthly_request_limit: oldKey.monthly_request_limit, expires_at: oldKey.expires_at,
      }).select('id,name,key_prefix,status,rate_limit_per_minute,allowed_origins,daily_request_limit,monthly_request_limit,expires_at,created_at,last_used_at').single();
      if (createError) return jsonResponse({ error: 'rotate_failed' }, 500, origin);

      const rotationResult = await revokePreviousKey(adminClient, userId, oldKey.id, newKey.id);
      if (rotationResult === 'conflict') return jsonResponse({ error: 'rotation_conflict', message: 'This API key was rotated by another request. Refresh the key list and try again.' }, 409, origin);
      if (rotationResult === 'error') return jsonResponse({ error: 'rotate_failed' }, 500, origin);
      return jsonResponse({
        key: { ...newKey, key_masked: maskKey(newKey.key_prefix), secret: key },
        warning: 'Store this API key now. It will not be shown again. The previous key has been revoked.',
      }, 201, origin);
    }

    return jsonResponse({ error: 'invalid_action' }, 400, origin);
  };
}
