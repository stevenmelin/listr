// Work that must keep going no matter which screen is showing: saving the photos for a new listing and
// asking the server to write it. Lives outside the React screens so leaving a screen doesn't cancel it.
import { addPhotos, ConnectionLost, getListing, startWriting, updateListing, type ReviseBody, type StartBody } from './api.ts';
import { errText, type ListingRow } from './format.ts';
import type { Photo } from './images.ts';

const uploading = new Set<string>();
export const isUploadingHere = (id: string) => uploading.has(id);

type OnRow = (row: ListingRow) => void;

/** Records a failure on the listing itself, so it shows wherever the listing is opened. */
async function markFailed(row: ListingRow, message: string, onRow: OnRow) {
  try {
    onRow(await updateListing(row.id, { gen_state: 'error', gen_error: message }));
  } catch (e) {
    onRow({ ...row, gen_state: 'error', gen_error: `${message} (This error couldn't be saved either: ${errText(e)})` });
  }
}

/**
 * Starts the server writing. If the connection drops (e.g. iPhone paused the app), the request may still have
 * arrived, so we look at the listing before calling it a failure.
 */
export async function requestWriting(row: ListingRow, body: StartBody | ReviseBody, onRow: OnRow): Promise<void> {
  onRow({ ...row, gen_state: 'working', gen_error: '', gen_started_at: new Date().toISOString() });
  try {
    await startWriting(body);
    const fresh = await getListing(row.id);
    if (fresh) onRow(fresh);
  } catch (e) {
    if (e instanceof ConnectionLost) {
      try {
        const fresh = await getListing(row.id);
        if (fresh && (fresh.gen_state === 'working' || fresh.gen_state === 'done')) { onRow(fresh); return; }
      } catch { /* fall through and report the original problem */ }
    }
    await markFailed(row, errText(e), onRow);
  }
}

/** New listing: save the photos, then hand over to the server. */
export async function runCreate(
  row: ListingRow, photos: Photo[], kind: StartBody['kind'], closing: string, onRow: OnRow,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  uploading.add(row.id);
  let current = row;
  try {
    const saved = await addPhotos(row, photos, (d) => onProgress?.(d, photos.length));
    current = saved.row;
    onRow(current);
  } catch (e) {
    uploading.delete(row.id);
    await markFailed(current, `The photos didn't finish saving: ${errText(e)}`, onRow);
    return;
  }
  uploading.delete(row.id);
  await requestWriting(current, { mode: 'create', listing_id: row.id, kind, closing }, onRow);
}
