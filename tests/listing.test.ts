import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanListing, fullPhotoPath, LISTING_TOOL, listingFromResponse, MAX_IMAGES, systemPrompt, userContent, validateRequest, VINTED_CONDITIONS } from '../supabase/functions/generate/listing.ts';

const img = { media_type: 'image/jpeg', data: 'abc' };

const ID = '0b8c2a52-6a1e-4d8e-9a43-1f7c0a4e9b11';
const empty = cleanListing({});

test('create request: needs a listing id, defaults to auto', () => {
  assert.throws(() => validateRequest({ mode: 'create' }), /listing_id/);
  assert.throws(() => validateRequest({ mode: 'create', listing_id: 'nope' }), /listing_id/);
  const r = validateRequest({ mode: 'create', listing_id: ID });
  assert.equal(r.mode === 'create' && r.kind, 'auto');
  assert.throws(() => validateRequest({ mode: 'create', listing_id: ID, kind: 'shoes' }), /Unknown item type/);
  assert.throws(() => validateRequest({ mode: 'nope', listing_id: ID }), /Unknown mode/);
});

test('create content: needs photos, includes her notes, caps photo count', () => {
  const r = validateRequest({ mode: 'create', listing_id: ID });
  assert.throws(() => userContent(r, [], '', empty), /no saved photos/);
  const c = userContent(r, Array(MAX_IMAGES + 3).fill(img), 'NWT size M', empty);
  assert.equal(c.filter((b) => b.type === 'image').length, MAX_IMAGES);
  assert.match(JSON.stringify(c), /NWT size M/);
});

test('revise: needs an instruction; carries the current listing; works without photos', () => {
  assert.throws(() => validateRequest({ mode: 'revise', listing_id: ID, instruction: '  ' }), /Say what to change/);
  const r = validateRequest({ mode: 'revise', listing_id: ID, instruction: 'shorter' });
  const c = userContent(r, [], '', cleanListing({ title: 'Pink Dress', description: 'D' }));
  assert.match((c.at(-1) as { text: string }).text, /shorter[\s\S]*|Pink Dress/);
  assert.match((c.at(-1) as { text: string }).text, /Pink Dress/);
});

test('full-quality photo copies sit in a full/ folder next to the saved copy', () => {
  assert.equal(fullPhotoPath('u/l/1700-1.jpg'), 'u/l/full/1700-1.jpg');
});

test('prompt carries her style examples and the closing line', () => {
  const p = systemPrompt('Smoke-free home!');
  assert.match(p, /She & Sky Magenta Pink 3\/4 Sleeve Blouse/);
  assert.match(p, /✨/);
  assert.match(p, /Smoke-free home!\n/);
  assert.match(p, /ALWAYS deliver the listing by calling the save_listing tool/);
  assert.equal(systemPrompt('   ').includes('closing line'), false);
  for (const c of VINTED_CONDITIONS) assert.ok(p.includes(c), `prompt lists condition ${c}`);
});

test('tool schema requires every field the app shows', () => {
  for (const k of ['title', 'description', 'details', 'price_low', 'price_high', 'price_note', 'checks', 'kind'])
    assert.ok((LISTING_TOOL.input_schema.required as readonly string[]).includes(k), k);
});

test('cleanListing drops junk values, fixes swapped prices, keeps only real conditions', () => {
  const l = cleanListing({
    kind: 'clothing', title: '  Pink  Dress ', description: 'a\r\n\r\n\r\n\r\nb',
    details: { brand: 'Unknown', size: 'L', condition: 'Great', colors: ['Pink', 'White', 'Red'] },
    price_low: 20.4, price_high: 12, checks: ['x', 3, ''],
  });
  assert.equal(l.title, 'Pink Dress');
  assert.equal(l.description, 'a\n\nb');
  assert.deepEqual(l.details, { size: 'L', colors: ['Pink', 'White'] });
  assert.equal(l.price_low, 12);
  assert.equal(l.price_high, 20);
  assert.deepEqual(l.checks, ['x']);
  assert.equal(cleanListing({ kind: 'shoe' }).kind, 'other');
});

test('listingFromResponse finds the tool call or explains why not', () => {
  const ok = listingFromResponse({ content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', name: 'save_listing', input: { kind: 'book', title: 'T', description: 'D', details: {} } }] });
  assert.equal(ok.kind, 'book');
  assert.throws(() => listingFromResponse({ content: [{ type: 'text', text: 'Here you go' }], stop_reason: 'end_turn' }), /end_turn.*It said: Here you go/);
  assert.throws(() => listingFromResponse({ content: [{ type: 'tool_use', name: 'save_listing', input: { title: '' } }] }), /empty title/);
});
