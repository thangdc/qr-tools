type ApiKeysQueryBuilder = {
  eq: (column: string, value: unknown) => ApiKeysQueryBuilder;
  select: (columns: string) => ApiKeysQueryBuilder;
  maybeSingle: () => Promise<{ data: { id: string } | null; error: unknown | null }>;
};

type ApiKeysQueryClient = {
  from: (table: string) => {
    update: (values: Record<string, unknown>) => ApiKeysQueryBuilder;
  };
};

type RotationResult = 'revoked' | 'conflict' | 'error';

/**
 * Compare-and-set the previous key's active status. If another rotation won
 * the race, revoke this request's replacement so only one active key remains.
 */
export async function revokePreviousKey(
  adminClient: ApiKeysQueryClient,
  userId: string,
  oldKeyId: string,
  newKeyId: string,
): Promise<RotationResult> {
  const { data: revokedOldKey, error: revokeError } = await adminClient
    .from('api_keys')
    .update({ status: 'revoked' })
    .eq('id', oldKeyId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .select('id')
    .maybeSingle();

  if (!revokeError && revokedOldKey) return 'revoked';

  const { error: cleanupError } = await adminClient
    .from('api_keys')
    .update({ status: 'revoked' })
    .eq('id', newKeyId)
    .eq('user_id', userId)
    .select('id')
    .maybeSingle();

  if (cleanupError) {
    console.error('Failed to revoke replacement API key after rotation did not complete.', cleanupError);
    return 'error';
  }

  return revokeError ? 'error' : 'conflict';
}
