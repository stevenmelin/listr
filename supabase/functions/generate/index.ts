// Listr "generate" edge function. The app saves the listing + photos first, then calls this with the listing id.
// This answers right away and keeps working in the background, writing the result into the listing row,
// so the phone can switch apps (or even reload) while the listing is written.
// Holds the Anthropic API key (secret ANTHROPIC_API_KEY) so it never reaches a phone or computer.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { encodeBase64 } from 'jsr:@std/encoding@1/base64';
import {
  cleanListing, DAILY_LIMIT, fullPhotoPath, LISTING_TOOL, listingFromResponse, MAX_IMAGES, STALE_WORKING_MS,
  systemPrompt, userContent, validateRequest, type GenReq, type ImageIn,
} from './listing.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const BUCKET = 'listing-photos';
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
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Row {
  id: string; kind: string; title: string; description: string; details: unknown; price_low: number | null; price_high: number | null;
  price_note: string; checks: unknown; notes: string; photo_paths: string[]; gen_state: string; gen_started_at: string | null;
}

async function loadImages(db: SupabaseClient, paths: string[]): Promise<ImageIn[]> {
  const out: ImageIn[] = [];
  for (const p of paths.slice(0, MAX_IMAGES)) {
    let r = await db.storage.from(BUCKET).download(fullPhotoPath(p)); // full quality if it's still there
    if (r.error) r = await db.storage.from(BUCKET).download(p);       // otherwise the saved copy
    if (r.error || !r.data) throw new Error(`Could not read photo ${p.split('/').pop()}: ${r.error?.message ?? 'empty'}`);
    out.push({ media_type: 'image/jpeg', data: encodeBase64(new Uint8Array(await r.data.arrayBuffer())) });
  }
  return out;
}

async function write(db: SupabaseClient, body: GenReq, row: Row, key: string, model: string) {
  const images = await loadImages(db, row.photo_paths);
  const current = cleanListing(row);
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      max_tokens: 8000, // room for the model's own thinking before it answers; only what's used is billed
      system: systemPrompt(body.closing),
      tools: [LISTING_TOOL],
      tool_choice: { type: 'auto' }, // newer models refuse forced tool use; the prompt requires the save_listing call
      messages: [{ role: 'user', content: userContent(body, images, row.notes, current) }],
    }),
  }).catch((e) => { throw new Error(`Could not reach the Claude API: ${msg(e)}`); });
  const text = await resp.text();
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error(`Claude API returned something that isn't JSON (HTTP ${resp.status}): ${text.slice(0, 500)}`); }
  if (!resp.ok) {
    const m = (parsed as { error?: { type?: string; message?: string } })?.error;
    throw new Error(`Claude API error (HTTP ${resp.status}${m?.type ? `, ${m.type}` : ''}): ${m?.message ?? text.slice(0, 500)}`);
  }
  const listing = listingFromResponse(parsed);
  const { error: upErr } = await db.from('listings').update({ ...listing, gen_state: 'done', gen_error: '' }).eq('id', row.id);
  if (upErr) throw new Error(`The listing was written but could not be saved: ${dbErr(upErr)}`);

  const usage = (parsed as { usage?: { input_tokens?: number; output_tokens?: number } }).usage ?? {};
  const { error: logErr } = await db.from('generations').insert({ model, input_tokens: usage.input_tokens ?? 0, output_tokens: usage.output_tokens ?? 0 });
  if (logErr) console.error('Could not log usage:', dbErr(logErr));
  // The full-quality copies were only needed for this; the smaller saved copies stay with the listing.
  const { error: rmErr } = await db.storage.from(BUCKET).remove(row.photo_paths.map(fullPhotoPath));
  if (rmErr) console.error('Could not tidy full-size photos:', rmErr.message);
}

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

  let body: GenReq;
  try { body = validateRequest(await req.json()); } catch (e) { return fail(400, msg(e)); }

  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) return fail(500, 'The Claude API key is not set up. In Supabase (project Listr) open Edge Functions > Secrets and add ANTHROPIC_API_KEY.');
  const model = Deno.env.get('LISTR_MODEL') || 'claude-sonnet-5-5';

  const { data: found, error: rowErr } = await db.from('listings')
    .select('id,kind,title,description,details,price_low,price_high,price_note,checks,notes,photo_paths,gen_state,gen_started_at')
    .eq('id', body.listing_id).maybeSingle();
  const row = found as Row | null;
  if (rowErr) return fail(500, `Could not read the listing: ${dbErr(rowErr)}`);
  if (!row) return fail(404, 'That listing no longer exists.');
  const started = row.gen_started_at ? Date.parse(row.gen_started_at) : 0;
  if (row.gen_state === 'working' && Date.now() - started < STALE_WORKING_MS) return json({ status: 'already-working' }, 202);
  if (body.mode === 'create' && !row.photo_paths.length) return fail(400, 'This listing has no saved photos. Add at least one photo, then try again.');

  const gen_request = body.mode === 'create' ? { mode: 'create', kind: body.kind } : { mode: 'revise', instruction: body.instruction };
  const { error: markErr } = await db.from('listings')
    .update({ gen_state: 'working', gen_error: '', gen_started_at: new Date().toISOString(), gen_request }).eq('id', row.id);
  if (markErr) return fail(500, `Could not start: ${dbErr(markErr)}`);

  const job = write(db, body, row, key, model).catch(async (e) => {
    console.error('Writing listing failed:', msg(e));
    const { error } = await db.from('listings').update({ gen_state: 'error', gen_error: msg(e) }).eq('id', row.id);
    if (error) console.error('Could not record the failure on the listing:', dbErr(error));
  });
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) {
    EdgeRuntime.waitUntil(job);
    return json({ status: 'started' }, 202);
  }
  await job; // no background support: finish before answering
  return json({ status: 'finished' }, 200);
});
