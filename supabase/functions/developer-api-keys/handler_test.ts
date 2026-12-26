import { createDeveloperApiKeysHandler } from './handler.ts';

type Row = Record<string, any>;

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private operation: 'select' | 'insert' | 'update' = 'select';
  private values: Row = {};
  private inserted: Row | null = null;
  private selected: string | null = null;
  private lowerBound: { column: string; value: string } | null = null;
  private ids: string[] | null = null;

  constructor(private table: string, private db: FakeDatabase) {}

  select(columns: string) { this.selected = columns; return this; }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  in(column: string, values: string[]) {
    this.ids = values;
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  gte(column: string, value: string) {
    this.lowerBound = { column, value };
    this.filters.push((row) => String(row[column]) >= value);
    return this;
  }
  order(_column: string, _options: unknown) { return this; }
  range(from: number, to: number) {
    this.filters.push(() => true);
    this.rangeBounds = [from, to];
    return this;
  }
  private rangeBounds: [number, number] | null = null;

  insert(values: Row) { this.operation = 'insert'; this.values = values; return this; }
  update(values: Row) { this.operation = 'update'; this.values = values; return this; }

  private async run() {
    const rows = this.db.tables[this.table] ?? (this.db.tables[this.table] = []);
    if (this.operation === 'insert') {
      this.inserted = { id: `${this.table}-${++this.db.sequence}`, created_at: new Date().toISOString(), ...this.values };
      rows.push(this.inserted);
      return { data: this.inserted, error: null };
    }
    const matching = rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.operation === 'update') {
      for (const row of matching) Object.assign(row, this.values);
    }
    let result = matching;
    if (this.rangeBounds) result = result.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
    return { data: result, error: null };
  }

  async single() {
    const result = await this.run();
    return { data: Array.isArray(result.data) ? result.data[0] ?? null : result.data, error: null };
  }
  async maybeSingle() {
    const result = await this.run();
    return { data: Array.isArray(result.data) ? result.data[0] ?? null : result.data, error: null };
  }
  then<TResult1 = { data: Row[] | Row; error: null }, TResult2 = never>(
    onfulfilled?: ((value: { data: Row[] | Row; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.run().then(onfulfilled ?? undefined, onrejected ?? undefined);
  }
}

class FakeDatabase {
  tables: Record<string, Row[]> = { api_keys: [], api_request_logs: [] };
  sequence = 0;
  from(table: string) { return new FakeQuery(table, this); }
}

function fixture(userId = 'user-a') {
  const db = new FakeDatabase();
  const handler = createDeveloperApiKeysHandler({
    getEnv: (name) => ({
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
      SUPABASE_ANON_KEY: 'anon-key',
    } as Record<string, string>)[name],
    createClient: (_url, key) => {
      if (key === 'service-role-secret') return { from: (table: string) => db.from(table) };
      return { auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) } };
    },
  });
  return { db, handler };
}

function request(method: string, path: string, body?: Row, token = 'valid-user-token') {
  return new Request(`https://project.supabase.co/functions/v1/developer-api-keys${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

Deno.test('create derives owner from verified identity and persists all client settings', async () => {
  const { db, handler } = fixture('verified-user');
  const response = await handler(request('POST', '', {
    action: 'create',
    name: ' Customer key ',
    user_id: 'attacker-controlled-user',
    allowedOrigins: ['https://shop.example', 'https://shop.example/'],
    rateLimitPerMinute: 120,
    dailyRequestLimit: 2500,
    monthlyRequestLimit: 45000,
  }));
  const payload = await response.json();
  if (response.status !== 201) throw new Error(JSON.stringify(payload));
  const [saved] = db.tables.api_keys;
  if (saved.user_id !== 'verified-user') throw new Error('Owner must come from verified auth identity.');
  if (saved.name !== 'Customer key') throw new Error('Name should be trimmed.');
  if (saved.allowed_origins.join(',') !== 'https://shop.example') throw new Error('Origins should be normalized and deduplicated.');
  if (saved.rate_limit_per_minute !== 120 || saved.daily_request_limit !== 2500 || saved.monthly_request_limit !== 45000) {
    throw new Error('All configured quota values must be persisted.');
  }
  if (payload.key.allowed_origins[0] !== 'https://shop.example' || payload.key.daily_request_limit !== 2500) {
    throw new Error('Create response must return saved settings.');
  }
  if (!payload.key.secret.startsWith('qr_live_')) throw new Error('New secret should be returned once.');
});

Deno.test('list and usage only include keys owned by authenticated caller', async () => {
  const { db, handler } = fixture('user-a');
  db.tables.api_keys.push(
    { id: 'a-key', user_id: 'user-a', name: 'A', key_prefix: 'qr_live_', status: 'active', rate_limit_per_minute: 30, created_at: new Date().toISOString() },
    { id: 'b-key', user_id: 'user-b', name: 'B', key_prefix: 'qr_live_', status: 'active', rate_limit_per_minute: 60, created_at: new Date().toISOString() },
  );
  db.tables.api_request_logs.push(
    { api_key_id: 'a-key', endpoint: '/v1/scan', status_code: 200, success: true, duration_ms: 12, created_at: new Date().toISOString() },
    { api_key_id: 'b-key', endpoint: '/v1/scan', status_code: 200, success: true, duration_ms: 12, created_at: new Date().toISOString() },
  );

  const listResponse = await handler(request('GET', ''));
  const list = await listResponse.json();
  if (list.keys.length !== 1 || list.keys[0].id !== 'a-key') throw new Error('List leaked another user key.');

  const usageResponse = await handler(request('GET', '?action=usage'));
  const usage = await usageResponse.json();
  if (usage.keyUsage.length !== 1 || usage.keyUsage[0].id !== 'a-key') throw new Error('Usage leaked another user key.');
  if (usage.summary.last30Days.requests !== 1) throw new Error('Usage logs must be scoped to owned key IDs.');
});

Deno.test('revoke cannot mutate another user key', async () => {
  const { db, handler } = fixture('user-a');
  db.tables.api_keys.push({ id: 'foreign-key', user_id: 'user-b', status: 'active', name: 'B' });
  const response = await handler(request('POST', '', { action: 'revoke', id: 'foreign-key' }));
  if (response.status !== 404) throw new Error(`Expected 404, got ${response.status}`);
  if (db.tables.api_keys[0].status !== 'active') throw new Error('Cross-user key was modified.');
});

Deno.test('rotate preserves origin and all quota settings while revoking previous key', async () => {
  const { db, handler } = fixture('user-a');
  db.tables.api_keys.push({
    id: 'old-key', user_id: 'user-a', name: 'Production key', status: 'active',
    rate_limit_per_minute: 90, allowed_origins: ['https://app.example'],
    daily_request_limit: 8000, monthly_request_limit: 90000,
    expires_at: '2027-01-01T00:00:00.000Z',
  });
  const response = await handler(request('POST', '', { action: 'rotate', id: 'old-key' }));
  const payload = await response.json();
  if (response.status !== 201) throw new Error(JSON.stringify(payload));
  const oldKey = db.tables.api_keys.find((key) => key.id === 'old-key');
  const replacement = db.tables.api_keys.find((key) => key.id !== 'old-key');
  if (!oldKey || !replacement) throw new Error('Expected previous and replacement key rows.');
  if (oldKey.status !== 'revoked') throw new Error('Previous key should be revoked.');
  if (replacement.user_id !== 'user-a' || replacement.allowed_origins[0] !== 'https://app.example') throw new Error('Rotation lost ownership/origin settings.');
  if (replacement.rate_limit_per_minute !== 90 || replacement.daily_request_limit !== 8000 || replacement.monthly_request_limit !== 90000) {
    throw new Error('Rotation did not preserve quota settings.');
  }
  if (replacement.expires_at !== '2027-01-01T00:00:00.000Z') throw new Error('Rotation did not preserve expiry.');
  if (payload.key.daily_request_limit !== 8000) throw new Error('Rotation response omitted settings.');
});

Deno.test('invalid quota settings are rejected without inserting a key', async () => {
  const { db, handler } = fixture();
  const response = await handler(request('POST', '', {
    action: 'create', name: 'Invalid', rateLimitPerMinute: 601,
  }));
  const payload = await response.json();
  if (response.status !== 400 || payload.error !== 'invalid_rate_limit') throw new Error('Invalid rate limit was not rejected.');
  if (db.tables.api_keys.length !== 0) throw new Error('Invalid settings must not create a key.');
});

Deno.test('missing or invalid bearer token is rejected before database access', async () => {
  const { db, handler } = fixture();
  const noAuth = new Request('https://project.supabase.co/functions/v1/developer-api-keys', { method: 'GET' });
  const response = await handler(noAuth);
  if (response.status !== 401) throw new Error('Missing bearer token should be rejected.');
  if (db.tables.api_keys.length !== 0) throw new Error('Unauthorized request must not access key rows.');
});

Deno.test('create rejects non-HTTPS customer origins without inserting a key', async () => {
  const { db, handler } = fixture();
  const response = await handler(request('POST', '', {
    action: 'create', name: 'Insecure origin',
    allowedOrigins: ['http://shop.example'],
  }));
  const payload = await response.json();
  if (response.status !== 400 || payload.error !== 'invalid_origin') {
    throw new Error('Non-local HTTP origins must be rejected.');
  }
  if (db.tables.api_keys.length !== 0) throw new Error('Invalid origin must not create a key.');
});

Deno.test('create rejects invalid daily and monthly limits without inserting a key', async () => {
  const cases = [
    { dailyRequestLimit: 0, expected: 'invalid_daily_limit' },
    { dailyRequestLimit: 10000001, expected: 'invalid_daily_limit' },
    { monthlyRequestLimit: 0, expected: 'invalid_monthly_limit' },
    { monthlyRequestLimit: 100000001, expected: 'invalid_monthly_limit' },
  ];

  for (const testCase of cases) {
    const { db, handler } = fixture();
    const response = await handler(request('POST', '', {
      action: 'create', name: 'Invalid quota', ...testCase,
    }));
    const payload = await response.json();
    if (response.status !== 400 || payload.error !== testCase.expected) {
      throw new Error(`Expected ${testCase.expected}, got ${response.status}:${payload.error}`);
    }
    if (db.tables.api_keys.length !== 0) {
      throw new Error(`Invalid ${testCase.expected} must not create a key.`);
    }
  }
});

Deno.test('OPTIONS preflight returns the configured client origin and required headers', async () => {
  const { handler } = fixture();
  const response = await handler(new Request(
    'https://project.supabase.co/functions/v1/developer-api-keys',
    {
      method: 'OPTIONS',
      headers: { Origin: 'https://client.thangdc.com' },
    },
  ));

  if (response.status !== 204) throw new Error(`Expected 204, got ${response.status}.`);
  if (response.headers.get('Access-Control-Allow-Origin') !== 'https://client.thangdc.com') {
    throw new Error('Preflight must allow the configured client origin.');
  }
  if (!response.headers.get('Access-Control-Allow-Headers')?.includes('authorization')) {
    throw new Error('Preflight must allow Authorization.');
  }
  if (!response.headers.get('Access-Control-Allow-Methods')?.includes('POST')) {
    throw new Error('Preflight must allow POST.');
  }
});
