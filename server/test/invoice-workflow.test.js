import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { lineAmount, lineTotal, spendByCurrency, summarizeInvoiceMaterials } from '../../shared/invoice.js';
import invoices from '../src/routes/invoices.js';
import organizations from '../src/routes/organizations.js';
import inventory from '../src/routes/inventory.js';

const id = '00000000-0000-4000-8000-000000000001';
const input = { organizationId: id, invoiceNumber: 'SAMPLE', currencyCode: 'egp' };
let server;
let base;
let db;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id }; req.supabase = db; next(); });
  app.use('/invoices', invoices);
  app.use('/organizations', organizations);
  app.use('/inventory', inventory);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => { server.close(); });
const post = (path, body) => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

test('decimal prices round once per line and incomplete subtotals stay blank', () => {
  assert.equal(lineAmount('3', '1.005'), 3.02);
  assert.equal(lineAmount('0.5', '19.99'), 10);
  assert.equal(lineAmount(0, 45), 0);
  assert.equal(lineAmount('', 5), null);
  assert.equal(lineTotal([{ amount: 0.1 }, { amount: 0.2 }]), 0.3);
  assert.equal(lineTotal([{ amount: 5 }, { amount: '' }]), null);
  assert.equal(lineTotal([]), null);
});

test('legacy, missing and foreign currency spends are never combined', () => {
  assert.deepEqual(spendByCurrency([
    { netSpend: 1, currencyCode: 'EGP' }, { netSpend: 2, currencyCode: 'USD' },
    { netSpend: 3 }, { netSpend: 0.05, currencyCode: 'EGP' }, { netSpend: null },
  ]), [['EGP', 1.05], ['USD', 2], ['', 3]]);
});

test('invoice API stores normalized currency and calculates missing totals', async () => {
  db = { from: () => ({ insert: row => ({ select: () => ({ single: () => ({ data: row }) }) }) }) };
  const response = await post('/invoices', { ...input, lineItems: [{ quantity: 3, unitPrice: 1.005 }] });
  assert.equal(response.status, 201);
  const { invoice } = await response.json();
  assert.equal(invoice.currency_code, 'EGP');
  assert.equal(invoice.line_items[0].amount, 3.02);
  assert.equal(invoice.net_spend, 3.02);
});

test('invalid codes, excess precision and unreviewed adjustments are rejected', async () => {
  for (const fields of [{ currencyCode: 'E' }, { netSpend: 3.333 },
    { lineItems: [{ quantity: 2, unitPrice: 3, amount: 5 }] },
    { lineItems: [{ amount: 6 }], netSpend: 7 }]) {
    assert.equal((await post('/invoices', { ...input, ...fields })).status, 400);
  }
});

test('reviewed OCR invoice uses the atomic document operation and reports conflicts', async () => {
  let call;
  db = { rpc(name, args) {
    call = { name, args };
    return { single: () => ({ data: args.invoice_data }) };
  } };
  const invoice = { ...input, sourceDocumentId: id, netSpend: 11, confirmAdjustedTotal: true, lineItems: [{ amount: 10 }] };
  assert.equal((await post('/invoices', invoice)).status, 201);
  assert.equal(call.name, 'create_invoice_with_document');
  assert.equal(call.args.source_document_id, id);
  assert.equal(call.args.invoice_data.net_spend, 11);
  db = { rpc: () => ({ single: () => ({ error: { code: 'P0002' } }) }) };
  assert.equal((await post('/invoices', invoice)).status, 409);
});

test('reviewed scans with no detected date or a long materials summary still save', async () => {
  const lines = [
    { description: 'Steel backing plate '.repeat(8).trim(), amount: 210 },
    { description: 'AA'.repeat(75) + ' 📦', amount: 142 },
    { description: 'Fixture (2x6m)', amount: 48 },
  ];
  const fullSummary = lines.map(line => line.description).join(', ');
  assert.ok(fullSummary.length > 300);
  const summary = summarizeInvoiceMaterials(lines);
  assert.ok(summary.length <= 300);
  assert.ok(summary.endsWith('…'));
  assert.equal(summarizeInvoiceMaterials([{ description: 'a'.repeat(298) + '📦x' }]), 'a'.repeat(298) + '…');
  assert.equal(summarizeInvoiceMaterials([{ description: 'Fixture (2x6m)' }, { description: 'Fixture (2x6m)' }]), 'Fixture (2x6m)');
  db = { rpc: (_name, args) => ({ single: () => ({ data: args.invoice_data }) }) };
  for (const invoiceDate of [null, '2025-03-12']) {
    const response = await post('/invoices', {
      ...input, sourceDocumentId: id, invoiceDate, unitCost: null,
      material: summary, netSpend: 400, lineItems: lines,
    });
    assert.equal(response.status, 201);
    const { invoice } = await response.json();
    assert.equal(invoice.invoice_date, invoiceDate);
    assert.equal(invoice.currency_code, 'EGP');
    assert.equal(invoice.unit_cost, null);
    assert.equal(invoice.material, summary);
    assert.equal(invoice.net_spend, 400);
    assert.deepEqual(invoice.line_items, lines);
  }
});

test('invoice pagination has a stable sort, one lookahead row and bounded inputs', async () => {
  const order = [];
  let range;
  db = { from() { return this; }, select() { return this; }, eq() { return this; },
    order(column) { order.push(column); return this; },
    range(start, end) { range = [start, end]; return { data: [{ id: 1 }, { id: 2 }, { id: 3 }] }; },
  };
  const path = base + '/invoices?organizationId=' + id;
  const response = await fetch(path + '&offset=50&limit=2');
  assert.deepEqual(await response.json(), { invoices: [{ id: 1 }, { id: 2 }], hasMore: true });
  assert.deepEqual(order, ['invoice_date', 'created_at', 'id']);
  assert.deepEqual(range, [50, 52]);
  assert.equal((await fetch(path + '&offset=-1')).status, 400);
  assert.equal((await fetch(path + '&limit=999')).status, 400);
});

test('workspace invitations use the account email and employee or manager role', async () => {
  let call;
  db = { rpc(name, args) { call = { name, args }; return { data: null }; } };
  const path = '/organizations/' + id + '/team';
  const invite = { action: 'invite', email: 'person@example.test', role: 'employee' };
  assert.equal((await post(path, invite)).status, 200);
  assert.equal(call.name, 'manage_workspace_team');
  assert.equal(call.args.recipient, invite.email);
  assert.equal(call.args.desired_role, 'employee');
  assert.equal((await post(path, { ...invite, role: 'owner' })).status, 400);
  assert.equal((await post(path, { action: 'suspend', id })).status, 200);
  assert.equal(call.args.operation, 'suspend');
});

test('stock view fetches all pages beyond the service row limit', async () => {
  const rows = Array.from({ length: 1050 }, (_, n) => ({ item_id: n, location_id: id, quantity_on_hand: '2.5' }));
  db = { from() { return this; }, select() { return this; }, eq() { return this; }, order() { return this; },
    range(start, end) { return { data: rows.slice(start, end + 1) }; },
  };
  const result = await (await fetch(base + '/inventory/stock?organizationId=' + id)).json();
  assert.equal(result.balances.length, rows.length);
  assert.equal(result.balances.at(-1).quantity, 2.5);
});

const version = '2026-12-09T20:10:04.123456+00:00';
const recordID = '00000000-0000-4000-8000-000000000002';
const editInput = { ...input, updatedAt: version, confirmAdjustedTotal: false,
  invoiceDate: null, buyerName: null, supplierName: null, factoryName: null,
  factoryRegion: null, material: null, sku: null, unitCost: null, netSpend: null,
  marginPercent: null, capacity: null, industry: null, ocrNotes: null, lineItems: [],
};
const mutate = (method, body) => fetch(base + '/invoices/' + recordID, {
  method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});
function invoiceMutationDb(result) {
  const call = { filters: [] };
  return { call, from(table) { call.table = table; return this; },
    update(row) { call.row = row; return this; },
    delete() { call.deleted = true; return this; },
    eq(column, value) { call.filters.push([column, value]); return this; },
    select(columns) { call.columns = columns; return this; },
    maybeSingle() { return result; },
  };
}

test('editing checks workspace and exact revision without writing private annotations or creator', async () => {
  db = invoiceMutationDb({ data: { id: recordID } });
  assert.equal((await mutate('PATCH', { ...editInput, buyerName: 'Updated' })).status, 200);
  assert.deepEqual(db.call.filters, [['organization_id', id], ['id', recordID], ['updated_at', version]]);
  assert.equal(db.call.row.buyer_name, 'Updated');
  for (const key of ['created_by', 'organization_id', 'private_tags', 'certifications', 'internships']) {
    assert.equal(Object.hasOwn(db.call.row, key), false);
  }
  assert.equal((await mutate('PATCH', { ...editInput, sourceDocumentId: id })).status, 400);
  assert.equal((await mutate('PATCH', { ...input, updatedAt: version })).status, 400);
  db = invoiceMutationDb({ data: null });
  assert.equal((await mutate('PATCH', editInput)).status, 409);
});

test('invoice deletion preserves document links, and stale or forbidden rows do not report deletion', async () => {
  const body = { organizationId: id, updatedAt: version };
  db = invoiceMutationDb({ data: { id: recordID } });
  const success = await mutate('DELETE', body);
  assert.deepEqual(await success.json(), { deletedId: recordID });
  assert.deepEqual(db.call.filters, [['organization_id', id], ['id', recordID], ['updated_at', version]]);
  db = invoiceMutationDb({ error: { code: '23503' } });
  const linked = await mutate('DELETE', body);
  assert.equal(linked.status, 409);
  assert.match((await linked.json()).error, /linked source/);
  db = invoiceMutationDb({ data: null });
  assert.equal((await mutate('DELETE', body)).status, 409);
  assert.equal((await mutate('DELETE', { organizationId: id })).status, 400);
});
