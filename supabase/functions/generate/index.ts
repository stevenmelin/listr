// Listr "generate" edge function: photos (+ her notes) -> Vinted title, description, details and price.
// Holds the Anthropic API key (secret ANTHROPIC_API_KEY) so it never reaches a phone or computer.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { DAILY_LIMIT, LISTING_TOOL, listingFromResponse, systemPrompt, userContent, validateRequest } from './listing.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fail = (status: number, error: string) => json({ error }, status);
// Supabase errors on HEAD/count requests can have an empty message; spell out everything they carry.
const dbErr = (e: { message?: string; code?: string; details?: string; hint?: string }) =>
  [e.message, e.code && `code ${e.code}`, e.details, e.hint].filter(Boolean).join(' · ') || 'no details (often a missing table permission)';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail(405, 'Use POST.');

  const auth = req.headers.get('Authorization') ?? '';
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !anon) return fail(500, 'Server is missing SUPABASE_URL / SUPABASE_ANON_KEY (Supabase normally provides these).');
  const db = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });

  const { data: userData, error: userErr } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (userErr || !userData?.user) return fail(401, `Not signed in: ${userErr?.message ?? 'no user'}`);
  const email = userData.user.email ?? '(no email)';

  const { data: allowed, error: allowErr } = await db.rpc('is_allowed');
  if (allowErr) return fail(500, `Could not check approval: ${dbErr(allowErr)}`);
  if (!allowed) return fail(403, `The account ${email} isn't approved to use Listr yet. Ask Steven to add it to the allowed_emails table in Supabase.`);

  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count, error: countErr } = await db.from('generations').select('id', { count: 'exact', head: true }).gte('created_at', since);
  if (countErr) return fail(500, `Could not check the daily limit: ${dbErr(countErr)}`);
  if ((count ?? 0) >= DAILY_LIMIT) return fail(429, `Daily safety limit reached (${DAILY_LIMIT} listings in 24 hours). Try again later.`);

  let body: ReturnType<typeof validateRequest>;
  try {
    body = validateRequest(await req.json());
  } catch (e) {
    return fail(400, e instanceof Error ? e.message : String(e));
  }

  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) return fail(500, 'The Claude API key is not set up. In Supabase (project Listr) open Edge Functions > Secrets and add ANTHROPIC_API_KEY.');
  const model = Deno.env.get('LISTR_MODEL') || 'claude-sonnet-5-5';

  let resp: Response;
  try {
    resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: 8000, // room for the model's own thinking before it answers; only what's used is billed
        system: systemPrompt(body.closing),
        tools: [LISTING_TOOL],
        tool_choice: { type: 'auto' }, // newer models refuse forced tool use; the prompt requires the save_listing call
        messages: [{ role: 'user', content: userContent(body) }],
      }),
    });
  } catch (e) {
    return fail(502, `Could not reach the Claude API: ${e instanceof Error ? e.message : String(e)}`);
  }
  const text = await resp.text();
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return fail(502, `Claude API returned something that isn't JSON (HTTP ${resp.status}): ${text.slice(0, 500)}`); }
  if (!resp.ok) {
    const m = (parsed as { error?: { type?: string; message?: string } })?.error;
    return fail(502, `Claude API error (HTTP ${resp.status}${m?.type ? `, ${m.type}` : ''}): ${m?.message ?? text.slice(0, 500)}`);
  }

  let listing;
  try { listing = listingFromResponse(parsed); } catch (e) { return fail(502, e instanceof Error ? e.message : String(e)); }

  const usage = (parsed as { usage?: { input_tokens?: number; output_tokens?: number } }).usage ?? {};
  const { error: logErr } = await db.from('generations').insert({ model, input_tokens: usage.input_tokens ?? 0, output_tokens: usage.output_tokens ?? 0 });
  if (logErr) console.error('Could not log usage:', dbErr(logErr)); // the listing is still good; don't throw it away

  return json({ listing, model });
});
