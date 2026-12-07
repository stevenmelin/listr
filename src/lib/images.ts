// Shrinks photos on the device before they go anywhere: a full-quality copy for Claude to read (deleted once
// the listing is written) and a smaller copy kept with the listing (also used when updating it later).

export interface Photo {
  id: string;
  name: string;
  preview: string;      // object URL for showing on screen
  full: Blob;           // JPEG, long edge <= AI_EDGE
  thumb: Blob;          // JPEG, long edge <= THUMB_EDGE
}

const AI_EDGE = 1568;   // Claude reads images up to about this size; bigger just costs more
const THUMB_EDGE = 1024; // big enough that Claude can still read tags when updating a saved listing

async function decode(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    const kind = file.type || file.name.split('.').pop() || 'unknown type';
    const heic = /heic|heif/i.test(kind);
    throw new Error(
      `Couldn't open "${file.name}" (${kind}): ${e instanceof Error ? e.message : String(e)}` +
        (heic ? ' — this computer can\'t read iPhone HEIC photos. Use the iPhone app, or export the photo as JPEG first.' : ''),
    );
  }
  URL.revokeObjectURL(url);
  return img;
}

function draw(img: HTMLImageElement, edge: number): HTMLCanvasElement {
  const w0 = img.naturalWidth, h0 = img.naturalHeight;
  if (!w0 || !h0) throw new Error('The photo has no size (it may be damaged).');
  const scale = Math.min(1, edge / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * scale));
  c.height = Math.max(1, Math.round(h0 * scale));
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('This device could not prepare the photo (no canvas).');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

function toBlob(c: HTMLCanvasElement, q: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not save the shrunk photo.'))), 'image/jpeg', q));
}

let seq = 0;
export async function preparePhoto(file: File): Promise<Photo> {
  const img = await decode(file);
  const big = draw(img, AI_EDGE);
  let quality = 0.85;
  let full = await toBlob(big, quality);
  while (full.size > 1_200_000 && quality > 0.5) { quality -= 0.1; full = await toBlob(big, quality); }
  const thumb = await toBlob(draw(img, THUMB_EDGE), 0.8);
  return {
    id: `p${Date.now()}-${seq++}`,
    name: file.name,
    preview: URL.createObjectURL(thumb),
    full,
    thumb,
  };
}

/** Image files from a drop or a paste (desktop). */
export function imageFiles(list: FileList | DataTransferItemList | null | undefined): File[] {
  if (!list) return [];
  const out: File[] = [];
  for (const it of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = 'getAsFile' in it ? (it.kind === 'file' ? it.getAsFile() : null) : it;
    if (f && (f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(f.name))) out.push(f);
  }
  return out;
}
