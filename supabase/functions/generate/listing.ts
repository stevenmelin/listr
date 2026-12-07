// Pure logic for the "generate" edge function: prompt, tool schema, request checks, output cleanup.
// No Deno or Node APIs here, so the tests can import it directly.

export const VINTED_CONDITIONS = ['New with tags', 'New without tags', 'Very good', 'Good', 'Satisfactory'] as const;
export const KINDS = ['clothing', 'book', 'other'] as const;
export type Kind = (typeof KINDS)[number];
export const MAX_IMAGES = 8;
export const DAILY_LIMIT = 150;

export interface ImageIn { media_type: string; data: string }
export interface Details {
  category?: string; brand?: string; size?: string; condition?: string; colors?: string[]; material?: string;
  book_title?: string; author?: string; isbn?: string; format?: string; language?: string; published?: string;
}
export interface Listing {
  kind: Kind; title: string; description: string; details: Details;
  price_low: number | null; price_high: number | null; price_note: string; checks: string[];
}
// The app saves the listing and its photos first, then asks the server to write it. The server reads the
// photos and the listing from the database and writes the result back, so it finishes even if the phone
// switches apps or reloads in the meantime.
export interface CreateReq { mode: 'create'; listing_id: string; kind: Kind | 'auto'; closing: string }
export interface ReviseReq { mode: 'revise'; listing_id: string; instruction: string; closing: string }
export type GenReq = CreateReq | ReviseReq;
export const GEN_STATES = ['uploading', 'working', 'done', 'error'] as const;
export type GenState = (typeof GEN_STATES)[number];
export const STALE_WORKING_MS = 3 * 60 * 1000; // a write that hasn't finished in 3 minutes is treated as failed

/** Where the full-quality copy of a saved photo lives (deleted once the listing has been written). */
export const fullPhotoPath = (thumbPath: string) => thumbPath.replace(/\/([^/]+)$/, '/full/$1');

const STYLE = `You write Vinted listings for a seller in the United States (prices in US dollars). She mostly sells women's clothing and books.

HOW HER LISTINGS LOOK (match this voice and layout closely)

Example 1 (clothing, brand unknown)
Title: Brown & Ivory Patterned Long Sleeve Blouse with Ruffle Details
Description:
Beautiful brown and ivory patterned blouse with a flattering V-neckline, delicate ruffle detailing, and feminine ruffled cuffs. Long sleeves and a lightweight feel make this a great piece for work, church, or everyday wear. Classic neutral colors that are easy to style with jeans or dress pants!

✨ Great condition
🤎 Neutral brown and ivory pattern
✨ Feminine, dressy-casual style

Example 2 (clothing, size and style name on the tag)
Title: Tummy Less High-Rise Dark Wash Skinny Jeans – Size 10
Description:
Classic dark wash skinny jeans! Features a flattering high-rise fit, traditional 5-pocket styling, and an inner slimming control panel. Easy to dress up or down and perfect for everyday wear.

✨ Size 10
✨ High-rise waist
✨ Skinny leg fit
✨ Inner slimming control panel
✨ Dark wash denim

New with tags!

Example 3 (clothing, brand on the label)
Title: She & Sky Magenta Pink 3/4 Sleeve Blouse
Description:
Beautiful She & Sky blouse in a vibrant magenta pink! Features a classic rounded neckline, flattering 3/4 length sleeves with cuff detailing, and a flowy high-low hem. Lightweight and versatile, making it perfect for work, church, or weekend outfits.

✨ Vibrant magenta pink
✨ 3/4 length sleeves
✨ Flowy high-low hem

RULES
Title
- Clothing: [Brand if known] [Color] [key style detail] [Item type], then " – Size X" when the size is known. Books: "[Book title] by [Author]", then " – Hardcover" or " – Paperback" when known.
- Plain words buyers search for. Aim for 40–70 characters, never more than 90. No emojis, no ALL CAPS, no hype words ("WOW", "L@@K", "must have").
Description
- One warm, upbeat paragraph of 2–4 sentences, then a blank line, then 3–6 short bullet lines.
- Every bullet starts with ✨. You may use one color heart (🤎 🤍 🖤 💗 💜 💙 💚 💛 🧡 ❤️) instead of ✨ on a bullet about the color. For books you may use 📖 instead of ✨.
- Include a bullet for size and for condition when known. End with a short line such as "New with tags!" only when that is true.
- For books: what the book is (genre, series, what it's about in one sentence if you know the book), format, and condition.
Facts
- Use only what the photos show or the seller's notes say. Never invent a brand, size, material blend, measurements, edition, or flaws. Read labels and tags carefully: brand, size, fiber content, and price tags are often visible.
- The seller's notes always win over what you see in the photos.
- If something important is unknown or unsure (size, brand, material, condition, edition), leave that detail empty and add a short item to "checks" telling her what to confirm. Never write "New with tags" unless tags are visible or her notes say so.
- If her notes mention a flaw (stain, pilling, missing button), mention it honestly but kindly in the description and set the condition to match.
Details (these fill the Vinted form)
- condition must be one of: ${VINTED_CONDITIONS.join(', ')}. Pick from tags/notes; if neither, suggest from the photos and add a check.
- colors: 1 or 2 simple color names (e.g. "Pink", "Brown", "Ivory", "Navy").
- category: a short Vinted-style category, e.g. "Women > Tops > Blouses", "Women > Jeans > Skinny", "Women > Dresses > Summer dresses", "Books > Fiction".
- For books also fill book_title, author, and when visible isbn, format (Hardcover/Paperback/Board book), language, published year.
Price
- A realistic Vinted US resale range in whole dollars for this exact item in this condition (Vinted shoppers expect thrift-level prices; new-with-tags and premium brands sell higher). Give price_low and price_high and one short sentence in price_note explaining it.`;

const FINISH = 'ALWAYS deliver the listing by calling the save_listing tool exactly once. Do not write the listing as a normal message, and do not ask questions: if something is unclear, make your best call and add it to "checks".';

export function systemPrompt(closing: string): string {
  const c = closing.trim();
  const base = c ? `${STYLE}\n\nHer closing line: end every description with this exact line on its own, after a blank line:\n${c}` : STYLE;
  return `${base}\n\n${FINISH}`;
}

export const LISTING_TOOL = {
  name: 'save_listing',
  description: 'Save the finished Vinted listing.',
  input_schema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: [...KINDS] },
      title: { type: 'string' },
      description: { type: 'string', description: 'Full description text with line breaks, paragraph then emoji bullets.' },
      details: {
        type: 'object',
        properties: {
          category: { type: 'string' }, brand: { type: 'string' }, size: { type: 'string' },
          condition: { type: 'string', enum: [...VINTED_CONDITIONS] },
          colors: { type: 'array', items: { type: 'string' }, maxItems: 2 },
          material: { type: 'string' },
          book_title: { type: 'string' }, author: { type: 'string' }, isbn: { type: 'string' },
          format: { type: 'string' }, language: { type: 'string' }, published: { type: 'string' },
        },
      },
      price_low: { type: 'number' },
      price_high: { type: 'number' },
      price_note: { type: 'string' },
      checks: { type: 'array', items: { type: 'string' }, description: 'Short things the seller should double-check before posting.' },
    },
    required: ['kind', 'title', 'description', 'details', 'price_low', 'price_high', 'price_note', 'checks'],
  },
} as const;

/** Throws an Error with a plain-language message when the request is unusable. */
export function validateRequest(body: unknown): GenReq {
  if (!body || typeof body !== 'object') throw new Error('Request body must be JSON.');
  const b = body as Record<string, unknown>;
  const str = (v: unknown, max: number, name: string) => {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') throw new Error(`${name} must be text.`);
    if (v.length > max) throw new Error(`${name} is too long (${v.length} characters, limit ${max}).`);
    return v;
  };
  const id = str(b.listing_id, 64, 'listing_id');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Missing or malformed listing_id.');
  const closing = str(b.closing, 500, 'Closing line');
  if (b.mode === 'create') {
    const kind = b.kind === undefined ? 'auto' : b.kind;
    if (kind !== 'auto' && !KINDS.includes(kind as Kind)) throw new Error(`Unknown item type "${String(kind)}".`);
    return { mode: 'create', listing_id: id, kind: kind as Kind | 'auto', closing };
  }
  if (b.mode === 'revise') {
    const instruction = str(b.instruction, 1000, 'Change request').trim();
    if (!instruction) throw new Error('Say what to change.');
    return { mode: 'revise', listing_id: id, instruction, closing };
  }
  throw new Error(`Unknown mode "${String(b.mode)}".`);
}

type Block = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

export function userContent(req: GenReq, images: ImageIn[], notes: string, current: Listing): Block[] {
  if (!images.length && req.mode === 'create') throw new Error('This listing has no saved photos. Add at least one photo.');
  if (images.length > MAX_IMAGES) images = images.slice(0, MAX_IMAGES);
  const pics: Block[] = images.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } }));
  const n = notes.trim() ? `Seller's notes (these override the photos): ${notes.trim()}` : 'Seller\'s notes: none.';
  if (req.mode === 'create') {
    const kind = req.kind === 'auto' ? 'Work out whether this is clothing, a book, or something else.' : `This item is: ${req.kind}.`;
    return [...pics, { type: 'text', text: `Write the Vinted listing for the item in ${images.length === 1 ? 'this photo' : `these ${images.length} photos`}. ${kind}\n${n}` }];
  }
  return [
    ...pics,
    {
      type: 'text',
      text: `Here is the current listing:\n${JSON.stringify(current, null, 2)}\n\n${n}\n\nChange it as follows, keeping everything else the same unless the change requires it: ${req.instruction}`,
    },
  ];
}

const s = (v: unknown, max = 5000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

/** Normalises whatever the model (or the app) sent into a well-formed Listing. */
export function cleanListing(raw: unknown): Listing {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = (o.details && typeof o.details === 'object' ? o.details : {}) as Record<string, unknown>;
  const details: Details = {};
  for (const k of ['category', 'brand', 'size', 'material', 'book_title', 'author', 'isbn', 'format', 'language', 'published'] as const) {
    const v = s(d[k], 200);
    if (v && !/^(unknown|n\/a|none|not visible)$/i.test(v)) details[k] = v;
  }
  const cond = s(d.condition, 50);
  if ((VINTED_CONDITIONS as readonly string[]).includes(cond)) details.condition = cond;
  if (Array.isArray(d.colors)) {
    const cs = d.colors.map((c) => s(c, 40)).filter(Boolean).slice(0, 2);
    if (cs.length) details.colors = cs;
  }
  let low = n(o.price_low), high = n(o.price_high);
  if (low !== null && high !== null && low > high) [low, high] = [high, low];
  const kind = KINDS.includes(o.kind as Kind) ? (o.kind as Kind) : 'other';
  return {
    kind,
    title: s(o.title, 200).replace(/\s+/g, ' '),
    description: s(o.description, 5000).replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n'),
    details,
    price_low: low,
    price_high: high,
    price_note: s(o.price_note, 500),
    checks: Array.isArray(o.checks) ? o.checks.map((c) => s(c, 300)).filter(Boolean).slice(0, 8) : [],
  };
}

/** Pulls the save_listing tool call out of a Messages API response, or explains why it isn't there. */
export function listingFromResponse(resp: unknown): Listing {
  const r = resp as { content?: Array<{ type: string; name?: string; input?: unknown }>; stop_reason?: string };
  const call = r?.content?.find((c) => c.type === 'tool_use' && c.name === LISTING_TOOL.name);
  if (!call) {
    const said = (r?.content ?? []).filter((c) => c.type === 'text').map((c) => (c as { text?: string }).text ?? '').join(' ').trim();
    throw new Error(`Claude did not return a listing (stop_reason: ${r?.stop_reason ?? 'unknown'})${said ? `. It said: ${said.slice(0, 300)}` : ''}`);
  }
  const l = cleanListing(call.input);
  if (!l.title || !l.description) throw new Error('Claude returned an empty title or description.');
  return l;
}
