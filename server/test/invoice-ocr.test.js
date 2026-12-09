import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInvoiceDate } from '../src/routes/invoice-ocr.js';

test('keeps valid ISO invoice dates in YYYY-MM-DD format', () => {
  assert.equal(normalizeInvoiceDate({ valueDate: '2030-06-02' }), '2030-06-02');
});

test('normalizes an ISO date-time value to its calendar date', () => {
  assert.equal(normalizeInvoiceDate({ valueDate: '2030-06-02T00:00:00Z' }), '2030-06-02');
});

test('recognizes unambiguous month-name invoice dates', () => {
  assert.equal(normalizeInvoiceDate({ content: 'June 2, 2030' }), '2030-06-02');
  assert.equal(normalizeInvoiceDate({ valueString: '2 June 2030' }), '2030-06-02');
});

test('does not guess ambiguous numeric date formats', () => {
  assert.equal(normalizeInvoiceDate({ content: '06/02/2030' }), null);
});

test('rejects impossible ISO calendar dates', () => {
  assert.equal(normalizeInvoiceDate({ valueDate: '2030-02-30' }), null);
});

test('returns null when Azure did not provide a usable date', () => {
  assert.equal(normalizeInvoiceDate(null), null);
  assert.equal(normalizeInvoiceDate({ content: 'Invoice date not found' }), null);
});

test('validates leap years and named-month calendar dates without rolling over', () => {
  assert.equal(normalizeInvoiceDate({ content: 'Feb. 29, 2028' }), '2028-02-29');
  assert.equal(normalizeInvoiceDate({ content: '30 February 2030' }), null);
  assert.equal(normalizeInvoiceDate({ content: '2030-06-02 extra text' }), null);
});
