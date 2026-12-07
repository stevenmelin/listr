// Pure helpers (no browser APIs) so the tests can run them in Node.
import type { Details, GenState, Kind, Listing } from '../../supabase/functions/generate/listing.ts';
import { STALE_WORKING_MS } from '../../supabase/functions/generate/listing.ts';

export type Status = 'draft' | 'listed' | 'sold';

export interface ListingRow extends Listing {
  id: string;
  user_id: string;
  created_at: string;
  updated_at: string;
  notes: string;
  status: Status;
  photo_paths: string[];
  gen_state: GenState;
  gen_error: string;
  gen_started_at: string | null;
  gen_request: { mode?: 'create' | 'revise'; kind?: Kind | 'auto'; instruction?: string };
}

export type Phase = 'busy' | 'done' | 'error' | 'interrupted' | 'stuck';
/**
 * What the listing screen should show. 'interrupted' = the photos never finished saving (app closed mid-upload);
 * 'stuck' = the server has been "working" far longer than it ever takes.
 */
export function phaseOf(r: Pick<ListingRow, 'gen_state' | 'gen_started_at' | 'updated_at'>, uploadingHere: boolean, now = Date.now()): Phase {
  if (r.gen_state === 'done') return 'done';
  if (r.gen_state === 'error') return 'error';
  if (r.gen_state === 'uploading') return uploadingHere || now - Date.parse(r.updated_at) < 90_000 ? 'busy' : 'interrupted';
  const started = r.gen_started_at ? Date.parse(r.gen_started_at) : 0;
  return now - started < STALE_WORKING_MS ? 'busy' : 'stuck';
}

export interface DetailRow { key: keyof Details; label: string; value: string }

const CLOTHING_ROWS: Array<[keyof Details, string]> = [
  ['category', 'Category'], ['brand', 'Brand'], ['size', 'Size'], ['condition', 'Condition'], ['colors', 'Colors'], ['material', 'Material'],
];
const BOOK_ROWS: Array<[keyof Details, string]> = [
  ['category', 'Category'], ['book_title', 'Book title'], ['author', 'Author'], ['isbn', 'ISBN'], ['format', 'Format'],
  ['language', 'Language'], ['published', 'Published'], ['condition', 'Condition'],
];

/** The rows to show under "Item details", in the order the Vinted form asks for them. Empty values show as blank rows. */
export function detailRows(kind: Kind, d: Details): DetailRow[] {
  const rows = kind === 'book' ? BOOK_ROWS : CLOTHING_ROWS;
  return rows.map(([key, label]) => {
    const v = d[key];
    return { key, label, value: Array.isArray(v) ? v.join(', ') : (v ?? '') };
  });
}

/** Turns what she typed in a detail box back into the stored shape. */
export function setDetail(d: Details, key: keyof Details, value: string): Details {
  const next: Details = { ...d };
  const v = value.trim();
  if (key === 'colors') {
    const cs = v.split(',').map((c) => c.trim()).filter(Boolean).slice(0, 2);
    if (cs.length) next.colors = cs; else delete next.colors;
  } else if (v) next[key] = v;
  else delete next[key];
  return next;
}

export function priceText(low: number | null, high: number | null): string {
  if (low === null && high === null) return '';
  if (low === null) return `$${high}`;
  if (high === null || high === low) return `$${low}`;
  return `$${low}–$${high}`;
}

/** A single asking price to paste: the middle of the range, rounded to a whole dollar. */
export function askingPrice(low: number | null, high: number | null): number | null {
  if (low === null && high === null) return null;
  if (low === null) return high;
  if (high === null) return low;
  return Math.round((low + high) / 2);
}

export const KIND_LABEL: Record<Kind, string> = { clothing: 'Clothing', book: 'Book', other: 'Other' };
export const STATUS_LABEL: Record<Status, string> = { draft: 'Draft', listed: 'Listed', sold: 'Sold' };

export function matchesSearch(l: Pick<ListingRow, 'title' | 'description' | 'details' | 'notes'>, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [l.title, l.description, l.notes, ...Object.values(l.details).flat()].join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function shortDate(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}

/** Readable text from any thrown thing, keeping the real message. */
export function errText(e: unknown): string {
  if (e instanceof Error) return e.message || e.name;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  try { return JSON.stringify(e); } catch { return String(e); }
}
