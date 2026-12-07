import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanListing, LISTING_TOOL, listingFromResponse, MAX_IMAGES, systemPrompt, userContent, validateRequest, VINTED_CONDITIONS } from '../supabase/functions/generate/listing.ts';

const img = { media_type: 'image/jpeg', data: 'abc' };

test('create request: needs a photo, defaults to auto, keeps notes', () => {
  assert.throws(() => validateRequest({ mode: 'create', images: [] }), /at least one photo/);
  const r = validateRequest({ mode: 'create', images: [img], notes: 'NWT size M' });
  assert.equal(r.mode, 'create');
  assert.equal(r.mode === 'create' && r.kind, 'auto');
  assert.match(JSON.stringify(userContent(r)), /NWT size M/);
});

test('create request: rejects too many photos, bad types, unknown kinds', () => {
  assert.throws(() => validateRequest({ mode: 'create', images: Array(MAX_IMAGES + 1).fill(img) }), /Too many photos/);
  assert.throws(() => validateRequest({ mode: 'create', images: [{ media_type: 'image/heic', data: 'x' }] }), /unsupported type/);
  assert.throws(() => validateRequest({ mode: 'create', images: [img], kind: 'shoes' }), /Unknown item type/);
  assert.throws(() => validateRequest({ mode: 'nope' }), /Unknown mode/);
});

test('revise request: needs an instruction and the current listing; photos optional', () => {
  assert.throws(() => validateRequest({ mode: 'revise', current: {}, instruction: '  ' }), /Say what to change/);
  assert.throws(() => validateRequest({ mode: 'revise', instruction: 'shorter' }), /Missing the listing/);
  const r = validateRequest({ mode: 'revise', current: { title: 'T', description: 'D' }, instruction: 'shorter' });
  assert.equal(r.images.length, 0);
  assert.match((userContent(r).at(-1) as { text: string }).text, /shorter/);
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
