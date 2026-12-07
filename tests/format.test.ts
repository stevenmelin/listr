import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askingPrice, detailRows, errText, matchesSearch, phaseOf, priceText, setDetail } from '../src/lib/format.ts';

test('detail rows follow the Vinted form and switch for books', () => {
  assert.deepEqual(detailRows('clothing', { colors: ['Pink', 'White'] }).map((r) => r.label), ['Category', 'Brand', 'Size', 'Condition', 'Colors', 'Material']);
  assert.equal(detailRows('clothing', { colors: ['Pink', 'White'] })[4].value, 'Pink, White');
  assert.ok(detailRows('book', {}).some((r) => r.key === 'author'));
});

test('editing a detail stores clean values and clears empty ones', () => {
  assert.deepEqual(setDetail({ brand: 'X' }, 'brand', '  '), {});
  assert.deepEqual(setDetail({}, 'colors', 'Pink,  Navy , Red'), { colors: ['Pink', 'Navy'] });
  assert.deepEqual(setDetail({}, 'size', ' M '), { size: 'M' });
});

test('prices', () => {
  assert.equal(priceText(12, 18), '$12–$18');
  assert.equal(priceText(15, 15), '$15');
  assert.equal(priceText(null, null), '');
  assert.equal(askingPrice(12, 19), 16);
  assert.equal(askingPrice(null, 9), 9);
});

test('search looks in title, details and notes', () => {
  const l = { title: 'Pink Dress', description: '', notes: 'gift', details: { brand: 'Entro', colors: ['Pink'] } };
  assert.ok(matchesSearch(l, 'entro pink'));
  assert.ok(matchesSearch(l, 'gift'));
  assert.ok(!matchesSearch(l, 'blue'));
});

test('errText keeps the real message', () => {
  assert.equal(errText(new Error('boom')), 'boom');
  assert.equal(errText({ message: 'x' }), 'x');
});

test('phase of a listing being written (used to resume after switching apps)', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const ago = (s: number) => new Date(now - s * 1000).toISOString();
  assert.equal(phaseOf({ gen_state: 'done', gen_started_at: null, updated_at: ago(1) }, false, now), 'done');
  assert.equal(phaseOf({ gen_state: 'working', gen_started_at: ago(30), updated_at: ago(30) }, false, now), 'busy');
  assert.equal(phaseOf({ gen_state: 'working', gen_started_at: ago(400), updated_at: ago(400) }, false, now), 'stuck');
  assert.equal(phaseOf({ gen_state: 'uploading', gen_started_at: null, updated_at: ago(300) }, true, now), 'busy');
  assert.equal(phaseOf({ gen_state: 'uploading', gen_started_at: null, updated_at: ago(300) }, false, now), 'interrupted');
  assert.equal(phaseOf({ gen_state: 'error', gen_started_at: ago(5), updated_at: ago(5) }, false, now), 'error');
});
