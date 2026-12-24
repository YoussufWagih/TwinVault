import test from 'node:test';
import assert from 'node:assert/strict';
import { blankInvoice } from '../../src/lib/invoiceDraft.js';

test('both linked and standalone manual invoices start without an invented date', () => {
  assert.equal(blankInvoice().invoiceDate, '');
  assert.equal(blankInvoice().sourceDocumentId, null);
  const linked = blankInvoice('stored-original');
  assert.equal(linked.sourceDocumentId, 'stored-original');
  assert.equal(linked.invoiceDate, '');
  assert.equal(linked.hasOcrSuggestions, undefined);
});
