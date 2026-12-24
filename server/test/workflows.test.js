import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { lineAmount } from '../../shared/invoice.js';

// Exercise real migrations in a disposable PostgreSQL database. Only the pieces
// normally supplied by the Supabase Auth and Storage services are fixtures.
const db = new PGlite({ extensions: { pgcrypto } });
const owner = '00000000-0000-4000-8000-000000000001';
const employee = '00000000-0000-4000-8000-000000000002';
const scalar = async (sql, ...args) => Object.values((await db.query(sql, args)).rows[0])[0];
const signIn = user => scalar("select set_config('request.jwt.claim.sub', $1, false)", user);
let org;

before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql as
      $$select current_setting('request.jwt.claim.sub', true)::uuid$$;
    grant usage on schema auth to authenticated;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean,
      file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text);
    create function storage.foldername(text) returns text[] language sql as
      $$select string_to_array($1, '/')$$;
  `);
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  for (const name of (await readdir(dir)).filter(name => name.endsWith('.sql')).sort()) {
    try { await db.exec(await readFile(new URL(name, dir), 'utf8')); }
    catch (error) { throw new Error(name + ': ' + error.message + ' at ' + error.position); }
  }
  await db.query("insert into auth.users values ($1,'owner@example.test',now()),($2,'employee@example.test',now())", [owner, employee]);
  await db.exec('set role authenticated');
  await signIn(owner);
  org = await scalar("select public.create_organization_for_current_user('Test workshop')");
});
after(() => db.close());

test('workspace creation activates its owner', async () => {
  assert.equal(await scalar('select role from organization_memberships where organization_id=$1', org), 'owner');
});

test('saving an invoice links its file and refuses a second link without a partial save', async () => {
  const doc = await scalar(`insert into documents (organization_id, storage_path, original_filename, content_type, size_bytes)
    values ($1, 'sample/path.pdf', 'sample.pdf', 'application/pdf', 42) returning id`, org);
  const save = number => scalar('select id from create_invoice_with_document($1, $2)', JSON.stringify({
    organization_id: org, invoice_number: number, currency_code: 'EGP', net_spend: 42.55,
    line_items: [{ description: 'Cotton', amount: 42.55 }],
  }), doc);
  const id = await save('ONE');
  assert.equal(await scalar('select invoice_id from documents where id=$1', doc), id);
  assert.equal(await scalar('select currency_code from invoices where id=$1', id), 'EGP');
  await assert.rejects(save('TWO'), /already linked/);
  assert.equal(await scalar("select count(*)::int from invoices where invoice_number='TWO'"), 0);
});

test('the printed invoice number can repeat across suppliers but not for the same normalized issuer', async () => {
  await signIn(owner);
  const save = supplier => scalar(`insert into invoices (organization_id, invoice_number, supplier_name)
    values ($1, '000001', $2) returning id`, org, supplier);
  const first = await save('QA Backing Plates');
  const second = await save('QA Packaging');
  assert.notEqual(first, second);
  await assert.rejects(save(' qa  backing plates  '), { code: '23505' });
  const unknown = await save(null);
  await assert.rejects(save('   '), { code: '23505' });
  assert.equal(await scalar("select count(*)::int from invoices where organization_id=$1 and invoice_number='000001'", org), 3);
  await assert.rejects(db.query("update invoices set supplier_name='QA Packaging' where id=$1", [unknown]), { code: '23505' });
  await db.query("update invoices set buyer_name='Corrected Buyer' where id=$1", [second]);
  assert.equal(await scalar("select buyer_name from invoices where id=$1", first), null);
  assert.equal(await scalar("select buyer_name from invoices where id=$1", second), 'Corrected Buyer');
});

test('verified invitee joins, changes roles and can be suspended and restored', async () => {
  await signIn(owner);
  const manage = (action, id, role) => scalar('select manage_workspace_team($1,$2,$3,$4,$5)',
    org, action, id, 'Employee@example.test', role);
  await manage('invite', null, 'employee');
  const pending = await scalar("select id from workspace_team($1) where status='pending'", org);
  await manage('revoke', pending, null);
  await manage('invite', null, 'employee');
  await signIn(employee);
  const invitation = await scalar('select id from my_workspace_invitations()');
  assert.notEqual(invitation, pending);
  assert.equal(await scalar('select accept_workspace_invitation($1)', invitation), org);
  const member = await scalar('select id from organization_memberships where user_id=$1', employee);
  assert.equal(await scalar('select count(*)::int from my_workspace_invitations()'), 0);
  await signIn(owner);
  await manage('role', member, 'manager');
  assert.equal(await scalar('select role from workspace_team($1) where id=$2', org, member), 'manager');
  await manage('suspend', member, null);
  assert.equal(await scalar('select status from workspace_team($1) where id=$2', org, member), 'suspended');
  await manage('restore', member, null);
  assert.equal(await scalar('select status from workspace_team($1) where id=$2', org, member), 'active');
});

test('receipt, transfer, BOM, production and sale reconcile against the stock ledger', async () => {
  await signIn(owner);
  const item = type => scalar("insert into inventory_items(organization_id,name,item_type,base_unit) values ($1,$2,$2,'pcs') returning id", org, type);
  const location = name => scalar('insert into storage_locations(organization_id,name) values ($1,$2) returning id', org, name);
  const partner = await scalar("insert into business_partners(organization_id,name,partner_type) values ($1,'Supplier','both') returning id", org);
  const input = await item('raw_material');
  const output = await item('finished_good');
  const warehouse = await location('Warehouse');
  const factory = await location('Factory');
  const move = async (type, source, destination, itemId, quantity) => {
    const id = await scalar(`select create_business_transaction($1,$2,current_date,$3,$4,$5,'EGP',null,null,$6)`,
      org, type, type === 'transfer' ? null : partner, source, destination,
      JSON.stringify([{ itemId, quantity, unitPrice: 2, lineTotal: quantity * 2 }]));
    return scalar('select post_business_transaction($1)', id);
  };
  const stock = async (itemId, where) => Number(await scalar(`select coalesce(sum(quantity_on_hand),0)
    from inventory_stock_balances where organization_id=$1 and item_id=$2 and location_id=$3`, org, itemId, where));
  await move('purchase', null, warehouse, input, 10);
  await move('transfer', warehouse, factory, input, 8);
  assert.equal(await stock(input, warehouse), 2);
  assert.equal(await stock(input, factory), 8);
  assert.equal(await scalar('select save_bill_of_material($1,$2,$3)', org, output,
    JSON.stringify([{ componentItemId: input, quantityPerUnit: 2 }])), 1);
  const batch = await scalar(`select create_production_order($1,'ORDER-1',current_date,'B1',$2,$3,$4,3,3,null,$5)`,
    org, factory, warehouse, output, JSON.stringify([{ itemId: input, quantityConsumed: 6, unitCost: 2 }]));
  const posted = await scalar('select post_production_order($1)', batch);
  assert.equal(posted.outputUnitCost, 4);
  assert.equal(await stock(input, factory), 2);
  assert.equal(await stock(output, warehouse), 3);
  await move('sale', warehouse, null, output, 1);
  await assert.rejects(move('sale', warehouse, null, output, 3), /Insufficient stock/);
  assert.equal(await stock(output, warehouse), 2);
});

test('invoice maintenance respects tenant and role policies, preserves source files and the audit trail', async () => {
  await signIn(owner);
  const add = (number) => scalar('insert into invoices(organization_id,invoice_number) values ($1,$2) returning id', org, number);
  const linked = await add('MAINT-LINKED');
  const manual = await add('MAINT-MANUAL');
  await scalar(`insert into documents(organization_id,invoice_id,storage_path,original_filename,content_type,size_bytes)
    values ($1,$2,'sample/kept.pdf','kept.pdf','application/pdf',42) returning id`, org, linked);
  await signIn(employee); // The prior test promoted this user to manager.
  assert.equal(await scalar("update invoices set buyer_name='Corrected' where id=$1 returning buyer_name", linked), 'Corrected');
  assert.equal(await scalar('with d as (delete from invoices where id=$1 returning id) select count(*)::int from d', manual), 0);
  const other = await scalar("select create_organization_for_current_user('Unrelated workshop')");
  const unrelated = await scalar("insert into invoices(organization_id,invoice_number) values ($1,'OTHER') returning id", other);
  await signIn(owner);
  assert.equal(await scalar("with u as (update invoices set buyer_name='Wrong' where id=$1 returning id) select count(*)::int from u", unrelated), 0);
  assert.equal(await scalar('with d as (delete from invoices where id=$1 returning id) select count(*)::int from d', unrelated), 0);
  await assert.rejects(db.query('delete from invoices where id=$1', [linked]), /foreign key/);
  assert.equal(await scalar('delete from invoices where id=$1 returning id', manual), manual);
  assert.equal(await scalar("select count(*)::int from audit_events where organization_id=$1 and action='delete' and entity_type='invoices' and entity_id=$2", org, manual), 1);
});

test('posted stock reversals preserve history, enforce workspace roles, and are idempotent', async () => {
  await signIn(owner);
  const differentOrg = await scalar("select public.create_organization_for_current_user('Other workshop')");
  const item = await scalar("insert into inventory_items(organization_id,name,item_type,base_unit) values ($1,'Reversal item','raw_material','pcs') returning id", org);
  const first = await scalar("insert into storage_locations(organization_id,name) values ($1,'Reversal origin') returning id", org);
  const second = await scalar("insert into storage_locations(organization_id,name) values ($1,'Reversal destination') returning id", org);
  const partner = await scalar("insert into business_partners(organization_id,name,partner_type) values ($1,'Reversal partner','both') returning id", org);
  const draft = (type, source, destination, quantities) => scalar(
    "select create_business_transaction($1,$2,current_date,$3,$4,$5,'EGP',null,null,$6)",
    org, type, type === 'transfer' ? null : partner, source, destination,
    JSON.stringify(quantities.map(quantity => ({ itemId: item, quantity, unitPrice: 2 }))),
  );
  const post = id => scalar('select post_business_transaction($1)', id);
  const reverse = (id, activeOrg = org) => scalar('select reverse_business_transaction($1,$2)', activeOrg, id);
  const stock = location => scalar('select coalesce(sum(quantity_on_hand),0)::int from inventory_stock_balances where organization_id=$1 and item_id=$2 and location_id=$3', org, item, location);

  const purchase = await draft('purchase', null, first, [4, 6]);
  await assert.rejects(reverse(purchase), { code: '22023' });
  await post(purchase);
  const transfer = await draft('transfer', first, second, [2, 3]);
  await post(transfer);
  const sale = await draft('sale', second, null, [2]);
  await post(sale);
  assert.deepEqual([await stock(first), await stock(second)], [5, 3]);

  await assert.rejects(reverse(purchase, differentOrg), { code: 'P0002' });
  const employeeMembership = await scalar('select id from organization_memberships where organization_id=$1 and user_id=$2', org, employee);
  await scalar("select manage_workspace_team($1,'role',$2,null,'employee')", org, employeeMembership);
  await signIn(employee);
  await assert.rejects(reverse(transfer), { code: '42501' });
  await signIn(owner);
  await assert.rejects(reverse(purchase), { code: '23514' });
  await assert.rejects(reverse(transfer), { code: '23514' });
  assert.equal(await scalar('select status from business_transactions where id=$1', transfer), 'posted');
  assert.equal(await scalar("select count(*)::int from stock_movements where transaction_id=$1 and movement_reason='transaction_reversal'", transfer), 0);

  assert.equal((await reverse(sale)).stockMovementsCreated, 1);
  assert.deepEqual([await stock(first), await stock(second)], [5, 5]);
  assert.equal((await reverse(transfer)).stockMovementsCreated, 4);
  assert.deepEqual([await stock(first), await stock(second)], [10, 0]);
  assert.equal((await reverse(purchase)).stockMovementsCreated, 2);
  assert.deepEqual([await stock(first), await stock(second)], [0, 0]);
  assert.equal((await reverse(purchase)).alreadyReversed, true);
  assert.equal(await scalar('select status from business_transactions where id=$1', purchase), 'void');
  assert.equal(await scalar('select count(*)::int from business_transaction_lines where transaction_id=$1', purchase), 2);
  assert.equal(await scalar("select count(*)::int from stock_movements where transaction_id=$1 and movement_reason='purchase_received'", purchase), 2);
  assert.equal(await scalar("select count(*)::int from stock_movements where transaction_id=$1 and movement_reason='transaction_reversal'", purchase), 2);
  assert.equal(await scalar("select count(*)::int from audit_events where entity_id=$1 and action='reverse' and actor_user_id=$2", purchase, owner), 1);
});

test('opening stock records existing units at each location with no vendor, price, or purchase', async () => {
  await signIn(owner);
  const tenant = await scalar("select create_organization_for_current_user('Opening count QA')");
  const item = await scalar("insert into inventory_items(organization_id,name,item_type,base_unit) values ($1,'QA brackets','traded_good','pcs') returning id", tenant);
  const location = (name) => scalar("insert into storage_locations(organization_id,name) values ($1,$2) returning id", tenant, name);
  const a = await location('QA main');
  const b = await location('QA overflow');
  const foreign = await scalar("insert into storage_locations(organization_id,name) values ($1,'Different tenant') returning id", org);
  const open = (where, qty) => scalar('select record_opening_stock($1,$2,$3,$4)', tenant, item, where, qty);
  await assert.rejects(open(foreign, 3), /active location/);
  await assert.rejects(open(a, 0), /positive quantity/);
  await assert.rejects(open(a, 0.00015), /four decimal/);
  const initial = await open(a, 20);
  await assert.rejects(open(a, 20), { code: '23505' });
  await scalar('select reverse_business_transaction($1,$2)', tenant, initial);
  const corrected = await open(a, 24);
  await open(b, 8);
  const balances = async () => Promise.all([a, b].map(async where => Number(await scalar(
    'select quantity_on_hand from inventory_stock_balances where organization_id=$1 and item_id=$2 and location_id=$3',
    tenant, item, where,
  ))));
  assert.deepEqual(await balances(), [24, 8]);
  assert.deepEqual((await db.query(`select t.transaction_type, t.status, t.partner_id, l.unit_price, l.line_total,
    m.unit_cost, m.movement_reason from business_transactions t join business_transaction_lines l on l.transaction_id=t.id
    join stock_movements m on m.transaction_id=t.id where t.id=$1`, [corrected])).rows, [{
    transaction_type: 'adjustment', status: 'posted', partner_id: null, unit_price: null,
    line_total: null, unit_cost: null, movement_reason: 'opening_count',
  }]);
  const partner = await scalar("insert into business_partners(organization_id,name,partner_type) values ($1,'QA trade partner','both') returning id", tenant);
  const move = async (type, source, destination, quantity) => {
    const id = await scalar(`select create_business_transaction($1,$2,current_date,$3,$4,$5,'EGP',null,null,$6)`,
      tenant, type, type === 'transfer' ? null : partner, source, destination,
      JSON.stringify([{ itemId: item, quantity }]));
    await scalar('select post_business_transaction($1)', id);
  };
  await move('purchase', null, a, 6);
  await move('transfer', a, b, 5);
  await move('sale', b, null, 4);
  assert.deepEqual(await balances(), [25, 9]);
  await assert.rejects(open(a, 25), { code: '23505' });
  await assert.rejects(open(b, 9), { code: '23505' });
  assert.equal(await scalar("select count(*)::int from audit_events where organization_id=$1 and action='post_opening_stock'", tenant), 3);
  await scalar("select manage_workspace_team($1,'invite',null,'employee@example.test','employee')", tenant);
  const invitation = await scalar("select id from workspace_team($1) where status='pending'", tenant);
  await signIn(employee);
  await scalar('select accept_workspace_invitation($1)', invitation);
  await assert.rejects(open(a, 1), { code: '42501' });
  await signIn(owner);
});

test('an importer archives its supplier invoice and resells the same SKU across two locations', async () => {
  await signIn(owner);
  const tenant = await scalar("select create_organization_for_current_user('Synthetic Importer QA')");
  const item = await scalar(`insert into inventory_items(organization_id,name,sku,item_type,base_unit)
    values ($1,'QA filters','TV-TRADE-01','traded_good','pcs') returning id`, tenant);
  const loc = name => scalar('insert into storage_locations(organization_id,name) values ($1,$2) returning id', tenant, name);
  const inbound = await loc('Receiving');
  const sales = await loc('Dispatch');
  const partner = (name, kind) => scalar(`insert into business_partners(organization_id,name,partner_type)
    values ($1,$2,$3) returning id`, tenant, name, kind);
  const supplier = await partner('Synthetic overseas supplier', 'supplier');
  const buyer = await partner('Synthetic reseller', 'customer');
  const stock = async () => Promise.all([inbound, sales].map(where => scalar(`select coalesce(sum(quantity_on_hand),0)::int
    from inventory_stock_balances where organization_id=$1 and item_id=$2 and location_id=$3`, tenant, item, where)));

  const archived = await scalar(`insert into invoices(organization_id,invoice_number,supplier_name,currency_code,net_spend)
    values ($1,'QA-IMPORT-001','Synthetic overseas supplier','USD',120) returning id`, tenant);
  assert.ok(archived);
  assert.deepEqual(await stock(), [0, 0], 'Archiving must not double-count the eventual receipt');

  const move = async (type, company, source, destination, currency, quantity, unitPrice) => {
    const id = await scalar(`select create_business_transaction($1,$2,current_date,$3,$4,$5,$6,null,null,$7)`,
      tenant, type, company, source, destination, currency, JSON.stringify([{ itemId: item, quantity, unitPrice, lineTotal: lineAmount(quantity, unitPrice) }]));
    await scalar('select post_business_transaction($1)', id);
    return id;
  };
  await move('purchase', supplier, null, inbound, 'USD', 12, 10);
  await move('transfer', null, inbound, sales, 'EGP', 8, null);
  const sale = await move('sale', buyer, sales, null, 'EGP', 3, 600);
  assert.deepEqual(await stock(), [4, 5]);
  assert.equal(await scalar('select currency_code from business_transactions where id=$1', sale), 'EGP');
  assert.equal(await scalar('select line_total::int from business_transaction_lines where transaction_id=$1', sale), 1800);
  await scalar('select reverse_business_transaction($1,$2)', tenant, sale);
  assert.deepEqual(await stock(), [4, 8]);
  assert.equal(await scalar('select currency_code from invoices where id=$1', archived), 'USD');
  assert.equal(await scalar('select count(*)::int from production_orders where organization_id=$1', tenant), 0);
});
