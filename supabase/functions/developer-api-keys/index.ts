import { createClient } from 'npm:@supabase/supabase-js@2';
import { createDeveloperApiKeysHandler } from './handler.ts';

Deno.serve(createDeveloperApiKeysHandler({
  createClient,
  getEnv: (name) => Deno.env.get(name),
}));
