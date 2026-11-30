import { revokePreviousKey } from './rotation.ts';

type KeyRow = { id: string; user_id: string; status: string };

function createFakeAdminClient(rows: KeyRow[]) {
  return {
    from(table: string) {
      if (table !== 'api_keys') throw new Error(`Unexpected table: ${table}`);
      return {
        update(values: Record<string, unknown>) {
          const filters: Record<string, unknown> = {};
          const query = {
            eq(column: string, value: unknown) {
              filters[column] = value;
              return query;
            },
            select(_columns: string) {
              return query;
            },
            async maybeSingle() {
              const row = rows.find((item) =>
                Object.entries(filters).every(([key, value]) => item[key as keyof KeyRow] === value)
              );
              if (!row) return { data: null, error: null };
              Object.assign(row, values);
              return { data: { id: row.id }, error: null };
            },
          };
          return query;
        },
      };
    },
  };
}

Deno.test('concurrent rotations leave exactly one active replacement', async () => {
  const rows: KeyRow[] = [
    { id: 'old-key', user_id: 'user-1', status: 'active' },
    { id: 'new-key-a', user_id: 'user-1', status: 'active' },
    { id: 'new-key-b', user_id: 'user-1', status: 'active' },
  ];
  const adminClient = createFakeAdminClient(rows);

  const results = await Promise.all([
    revokePreviousKey(adminClient, 'user-1', 'old-key', 'new-key-a'),
    revokePreviousKey(adminClient, 'user-1', 'old-key', 'new-key-b'),
  ]);

  if (results.filter((result) => result === 'revoked').length !== 1) {
    throw new Error(`Expected exactly one successful rotation, got: ${results.join(', ')}`);
  }
  if (results.filter((result) => result === 'conflict').length !== 1) {
    throw new Error(`Expected exactly one conflict, got: ${results.join(', ')}`);
  }
  if (rows.find((row) => row.id === 'old-key')?.status !== 'revoked') {
    throw new Error('The previous key must be revoked.');
  }
  if (rows.filter((row) => row.id.startsWith('new-key-') && row.status === 'active').length !== 1) {
    throw new Error('Exactly one replacement key must remain active.');
  }
});

Deno.test('rotation conflict revokes only the losing request replacement', async () => {
  const rows: KeyRow[] = [
    { id: 'old-key', user_id: 'user-1', status: 'revoked' },
    { id: 'new-key', user_id: 'user-1', status: 'active' },
    { id: 'other-users-key', user_id: 'user-2', status: 'active' },
  ];
  const result = await revokePreviousKey(createFakeAdminClient(rows), 'user-1', 'old-key', 'new-key');

  if (result !== 'conflict') throw new Error(`Expected conflict, got ${result}`);
  if (rows.find((row) => row.id === 'new-key')?.status !== 'revoked') {
    throw new Error('The losing replacement key must be revoked.');
  }
  if (rows.find((row) => row.id === 'other-users-key')?.status !== 'active') {
    throw new Error('A different user key must remain untouched.');
  }
});
