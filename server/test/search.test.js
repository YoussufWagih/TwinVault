import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesBilingualQuery, matchesLoadedInvoiceQuery } from '../../src/lib/search.js';

test('the Public Index still matches mixed Arabic and English terms', () => {
  assert.equal(matchesBilingualQuery('Organic Cotton GOTS', 'قُطْن GOTS'), true);
  assert.equal(matchesBilingualQuery('Organic Cotton GOTS', 'قُطْن ISO'), false);
});

test('loaded invoice search includes line-only descriptions and Arabic-Indic invoice numbers', () => {
  const record = { id: 'TV-1042', material: 'Synthetic materials', lineItems: [
    { description: 'قِطعة سِيراميك A17' }, null, { description: 'Banner (2x6m)' },
  ] };
  assert.equal(matchesLoadedInvoiceQuery(record, 'TV-١٠٤٢'), true);
  assert.equal(matchesLoadedInvoiceQuery(record, 'سيراميك a17'), true);
  assert.equal(matchesLoadedInvoiceQuery(record, '2x6m'), true);
  assert.equal(matchesLoadedInvoiceQuery(record, 'سيراميك A99'), false);
  assert.equal(matchesLoadedInvoiceQuery({ id: 'legacy' }, 'legacy'), true);
});
