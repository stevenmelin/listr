import { createClient, type Session } from '@supabase/supabase-js';
import { PHOTO_BUCKET, SUPABASE_KEY, SUPABASE_URL } from '../config.ts';
import { fullPhotoPath, type Kind } from '../../supabase/functions/generate/listing.ts';
import type { ListingRow, Status } from './format.ts';
import type { Photo } from './images.ts';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'listr.auth' },
});

type DbError = { message?: string; code?: string; details?: string; hint?: string };
const dbErr = (e: DbError) => [e.message, e.code && `code ${e.code}`, e.details, e.hint].filter(Boolean).join(' · ') || 'no details from the server';
const must = <T,>(r: { data?: T | null; error: DbError | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${dbErr(r.error)}`);
  return r.data as T;
};

// ---------- account ----------
export async function signIn(email: string, password: string, create: boolean): Promise<void> {
  const e = email.trim().toLowerCase();
  if (!e || !password) throw new Error('Enter your email and a password.');
  if (create) {
    const r = await sb.auth.signUp({ email: e, password });
    if (r.error) throw new Error(`Could not create the account: ${r.error.message}`);
    if (!r.data.session) throw new Error('Account created, but Supabase wants the email confirmed first. Ask Steven to turn off "Confirm email" in Supabase (Authentication > Sign In / Providers > Email), then sign in.');
  } else {
    const r = await sb.auth.signInWithPassword({ email: e, password });
    if (r.error) throw new Error(`Could not sign in: ${r.error.message}`);
  }
}
export async function signOut() { must(await sb.auth.signOut(), 'Sign out failed'); }
export async function isAllowed(): Promise<boolean> { return must(await sb.rpc('is_allowed'), 'Could not check approval') === true; }
export async function isAdmin(): Promise<boolean> { return must(await sb.rpc('is_admin'), 'Could not check admin access') === true; }
/** Admin only: give an approved account a new password (Supabase's free email can't send reset emails). */
export async function adminSetPassword(email: string, password: string): Promise<void> {
  must(await sb.rpc('admin_set_password', { target_email: email.trim().toLowerCase(), new_password: password }), 'Could not reset the password');
}
export function closingLine(s: Session | null): string {
  const v = s?.user.user_metadata?.closing;
  return typeof v === 'string' ? v : '';
}
export async function saveClosingLine(text: string) {
  const r = await sb.auth.updateUser({ data: { closing: text.trim() } });
  if (r.error) throw new Error(`Could not save the closing line: ${r.error.message}`);
}

// ---------- AI (runs on the server in the background; results are written into the listing) ----------
export type StartResult = 'started' | 'already-working' | 'finished';
export interface StartBody { mode: 'create'; listing_id: string; kind: Kind | 'auto'; closing: string }
export interface ReviseBody { mode: 'revise'; listing_id: string; instruction: string; closing: string }

/** Asks the server to write (or update) a listing. Throws the server's real message; a lost connection throws ConnectionLost. */
export class ConnectionLost extends Error {}
export async function startWriting(body: StartBody | ReviseBody): Promise<StartResult> {
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('You are signed out. Sign in again.');
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/generate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new ConnectionLost(`Lost the connection to Listr's server: ${e instanceof Error ? e.message : String(e)}`);
  }
  const text = await res.text();
  let j: { status?: StartResult; error?: string; message?: string; msg?: string } = {};
  try { j = JSON.parse(text); } catch { /* fall through with the raw text */ }
  if (!res.ok || !j.status) throw new Error(j.error || j.message || j.msg || `Server error (HTTP ${res.status}): ${text.slice(0, 300) || 'empty reply'}`);
  return j.status;
}

// ---------- listings ----------
const COLS = 'id,user_id,created_at,updated_at,kind,title,description,details,price_low,price_high,price_note,checks,notes,status,photo_paths,gen_state,gen_error,gen_started_at,gen_request';

export async function loadListings(): Promise<ListingRow[]> {
  return must(await sb.from('listings').select(COLS).order('created_at', { ascending: false }).limit(1000), 'Could not load your listings') as ListingRow[];
}
export async function getListing(id: string): Promise<ListingRow | null> {
  return must(await sb.from('listings').select(COLS).eq('id', id).maybeSingle(), 'Could not check on the listing') as ListingRow | null;
}
/** An empty listing that the photos are saved into before the server writes it. */
export async function createDraft(kind: Kind | 'auto', notes: string): Promise<ListingRow> {
  return must(
    await sb.from('listings').insert({ kind: kind === 'auto' ? 'other' : kind, notes, status: 'draft', gen_state: 'uploading' }).select(COLS).single(),
    'Could not start the listing',
  ) as ListingRow;
}
export type ListingPatch = Partial<Pick<ListingRow, 'kind' | 'title' | 'description' | 'details' | 'price_low' | 'price_high' | 'price_note' | 'checks' | 'notes' | 'status' | 'photo_paths' | 'gen_state' | 'gen_error'>>;
export async function updateListing(id: string, patch: ListingPatch): Promise<ListingRow> {
  return must(await sb.from('listings').update(patch).eq('id', id).select(COLS).single(), 'Could not save your change') as ListingRow;
}
export async function deleteListing(row: ListingRow) {
  if (row.photo_paths.length) must(await sb.storage.from(PHOTO_BUCKET).remove([...row.photo_paths, ...row.photo_paths.map(fullPhotoPath)]), 'Could not delete the photos');
  must(await sb.from('listings').delete().eq('id', row.id), 'Could not delete the listing');
}
export async function setStatus(id: string, status: Status) { return updateListing(id, { status }); }

// ---------- photos ----------
/** Saves photos onto a listing, after the ones it already has: a full-quality copy for the AI and a smaller one to keep. */
export async function addPhotos(row: ListingRow, photos: Photo[], onProgress?: (done: number) => void): Promise<{ row: ListingRow; paths: string[] }> {
  const stamp = Date.now();
  const paths: string[] = [];
  for (let i = 0; i < photos.length; i++) {
    const path = `${row.user_id}/${row.id}/${stamp}-${i + 1}.jpg`;
    must(await sb.storage.from(PHOTO_BUCKET).upload(fullPhotoPath(path), photos[i].full, { contentType: 'image/jpeg', upsert: true }), `Could not save photo ${i + 1}`);
    must(await sb.storage.from(PHOTO_BUCKET).upload(path, photos[i].thumb, { contentType: 'image/jpeg', upsert: true }), `Could not save photo ${i + 1}`);
    paths.push(path);
    onProgress?.(i + 1);
  }
  return { row: await updateListing(row.id, { photo_paths: [...row.photo_paths, ...paths] }), paths };
}
export async function removePhoto(row: ListingRow, path: string): Promise<ListingRow> {
  must(await sb.storage.from(PHOTO_BUCKET).remove([path, fullPhotoPath(path)]), 'Could not delete the photo');
  return updateListing(row.id, { photo_paths: row.photo_paths.filter((p) => p !== path) });
}

const urlCache = new Map<string, { url: string; until: number }>();
export async function photoUrls(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const need = paths.filter((p) => { const c = urlCache.get(p); if (c && c.until > now) { out[p] = c.url; return false; } return true; });
  for (let i = 0; i < need.length; i += 100) {
    const batch = need.slice(i, i + 100);
    const signed = must(await sb.storage.from(PHOTO_BUCKET).createSignedUrls(batch, 3600), 'Could not load photos');
    for (const s of signed ?? []) if (s.signedUrl && s.path) { out[s.path] = s.signedUrl; urlCache.set(s.path, { url: s.signedUrl, until: now + 50 * 60 * 1000 }); }
  }
  return out;
}

export async function usageLast30Days(): Promise<number> {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const r = await sb.from('generations').select('id', { count: 'exact', head: true }).gte('created_at', since);
  if (r.error) throw new Error(`Could not load usage: ${dbErr(r.error)}`);
  return r.count ?? 0;
}
