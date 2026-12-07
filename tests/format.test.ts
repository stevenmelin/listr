import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askingPrice, detailRows, errText, matchesSearch, priceText, setDetail } from '../src/lib/format.ts';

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
