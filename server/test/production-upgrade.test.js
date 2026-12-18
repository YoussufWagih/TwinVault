import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkPrivateOriginals } from '../../scripts/check-private-originals.mjs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const releaseMigrations = [
  '202612100001_invoice_workflow.sql',
  '202612100002_workspace_team.sql',
  '202612100004_reverse_stock_transactions.sql',
  '202612150001_scope_invoice_number_by_supplier.sql',
  '202612160001_opening_stock.sql',
];

test('the release migrations preserve populated baseline invoices, source files and stock', async (t) => {
  // This test is deliberately local and cannot connect to Supabase.
  const db = new PGlite({ extensions: { pgcrypto } });
  t.after(() => db.close());
  const rows = async (sql, ...args) => (await db.query(sql, args)).rows;
  const scalar = async (sql, ...args) => Object.values((await rows(sql, ...args))[0])[0];
  const signIn = async (id) => scalar("select set_config('request.jwt.claim.sub', $1, false)", id);
  const owner = '00000000-0000-4000-8000-000000000021';
  const otherOwner = '00000000-0000-4000-8000-000000000022';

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
  const files = (await readdir(dir)).filter(name => name.endsWith('.sql')).sort();
  const cut = files.indexOf('202612080008_bills_of_materials.sql');
  assert.ok(cut >= 0, 'The known production baseline must exist');
  assert.deepEqual(files.slice(cut + 1, cut + 1 + releaseMigrations.length), releaseMigrations);
  const migrate = async (names) => {
    for (const name of names) {
      try { await db.exec(await readFile(new URL(name, dir), 'utf8')); }
      catch (error) { throw new Error(name + ': ' + error.message, { cause: error }); }
    }
  };
  await migrate(files.slice(0, cut + 1));

  await rows("insert into auth.users values ($1,'qa-owner@example.test',now()),($2,'qa-other@example.test',now())", owner, otherOwner);
  await db.exec('set role authenticated');
  await signIn(otherOwner);
  const otherOrg = await scalar("select create_organization_for_current_user('Unrelated baseline workspace')");
  const otherInvoice = await scalar(
    "insert into invoices(organization_id,invoice_number) values ($1,'UNRELATED') returning id", otherOrg);
  await signIn(owner);
  const org = await scalar("select create_organization_for_current_user('Baseline workshop')");
  const invoice = await scalar(`
    insert into invoices(organization_id,invoice_number,buyer_name,net_spend,line_items)
    values ($1,'LEGACY-INV','Synthetic buyer',450,'[{"description":"Steel plates","quantity":10,"amount":450}]') returning id`, org);
  const path = `${org}/${owner}/legacy-original.pdf`;
  const document = await scalar(`
    insert into documents(organization_id,invoice_id,storage_path,original_filename,content_type,size_bytes)
    values ($1,$2,$3,'legacy-original.pdf','application/pdf',82) returning id`, org, invoice, path);
  const item = await scalar("insert into inventory_items(organization_id,name,item_type,base_unit) values ($1,'Steel plates','raw_material','pcs') returning id", org);
  const receiving = await scalar("insert into storage_locations(organization_id,name) values ($1,'Receiving') returning id", org);
  const supplier = await scalar("insert into business_partners(organization_id,name,partner_type) values ($1,'Synthetic partner','supplier') returning id", org);
  const draftReceipt = () => scalar(`select create_business_transaction($1,'purchase',current_date,$2,null,$3,'EGP',null,null,$4)`,
    org, supplier, receiving, JSON.stringify([{ itemId: item, quantity: 10, unitPrice: 45 }]));
  const receipt = await draftReceipt();
  await scalar("select post_business_transaction($1)", receipt);

  const stock = () => scalar(`
    select coalesce(sum(quantity_on_hand),0)::int from inventory_stock_balances
    where organization_id=$1 and item_id=$2 and location_id=$3`, org, item, receiving);
  const movementHistory = () => rows(`select movement_reason, quantity_delta::int as change
    from stock_movements where organization_id=$1 and item_id=$2 order by movement_reason, change`, org, item);
  const legacySnapshot = async () => ({
    invoice: await rows("select id,invoice_number,buyer_name,net_spend,line_items from invoices where id=$1", invoice),
    document: await rows("select id,invoice_id,storage_path,original_filename,content_type,size_bytes from documents where id=$1", document),
    privateBucket: await scalar("select not public from storage.buckets where id='private-invoices'"),
    stock: await stock(),
    moves: await movementHistory(),
  });
  // storage.buckets is supplied by Supabase in production; grant only to read this fixture's privacy flag.
  await db.exec('reset role; grant usage on schema storage to authenticated; grant select on storage.buckets to authenticated;');
  await db.query("insert into storage.objects (bucket_id,name) values ('private-invoices',$1)", [path]);
  await db.exec('set role authenticated');
  const before = await legacySnapshot();
  assert.equal(before.stock, 10);
  assert.equal(before.privateBucket, true);
  assert.equal(before.document[0].invoice_id, invoice);
  assert.deepEqual(before.moves, [{ movement_reason: 'purchase_received', change: 10 }]);

  await db.exec('reset role');
  await migrate(releaseMigrations);
  assert.equal(await scalar("select count(*)::int from storage.objects where bucket_id='private-invoices' and name=$1", path), 1);
  await db.exec('set role authenticated');
  await signIn(owner);
  assert.deepEqual(await legacySnapshot(), before);
  // Unknown currencies on old records must not become USD or EGP by default.
  assert.equal(await scalar('select currency_code from invoices where id=$1', invoice), null);
  assert.equal(await scalar("select count(*)::int from invoices where id=$1", otherInvoice), 0);
  await assert.rejects(rows('delete from invoices where id=$1', invoice), /foreign key/);

  // The currently live API's pre-upgrade insert shape and stock posting RPC still work.
  const rollbackShape = await scalar("insert into invoices(organization_id,invoice_number,net_spend) values ($1,'OLD-API-SHAPE',20) returning id", org);
  assert.ok(rollbackShape);
  const newReceiptFromOldShape = await draftReceipt();
  await scalar("select post_business_transaction($1)", newReceiptFromOldShape);
  assert.equal(await stock(), 20);
  // The new reversal also works on a transaction that predates the release.
  await scalar("select reverse_business_transaction($1,$2)", org, receipt);
  assert.equal(await scalar("select status from business_transactions where id=$1", receipt), 'void');
  assert.equal(await stock(), 10);
  assert.deepEqual(await movementHistory(), [
    { movement_reason: 'purchase_received', change: 10 },
    { movement_reason: 'purchase_received', change: 10 },
    { movement_reason: 'transaction_reversal', change: -10 },
  ]);
  // Records written by the new application must survive even when deploying
  // replacement application code. Mocked storage tables prove linkage, not bytes.
  const pair = [];
  for (const fixture of [
    { supplier: 'Synthetic EGP supplier', currency: 'EGP', total: 400, filename: 'egp-original.png' },
    { supplier: 'Synthetic USD supplier', currency: 'USD', total: 755, filename: 'usd-original.png' },
  ]) {
    const original = await scalar(
      `insert into documents(organization_id,storage_path,original_filename,content_type,size_bytes)
         values ($1,$2,$3,'image/png',42) returning id`, org, `${org}/${owner}/${fixture.filename}`, fixture.filename);
    const row = (await rows('select * from create_invoice_with_document($1::jsonb,$2)', JSON.stringify({
      organization_id: org, invoice_number: '000001', supplier_name: fixture.supplier,
      currency_code: fixture.currency, net_spend: fixture.total, created_by: owner,
    }), original))[0];
    pair.push({ ...fixture, invoice: row.id, original });
  }
  assert.notEqual(pair[0].invoice, pair[1].invoice);
  for (const fixture of pair) {
    assert.deepEqual(await rows(`
      select i.invoice_number, i.supplier_name, i.currency_code, i.net_spend::int as total,
             d.id as original, d.original_filename
      from invoices i join documents d on d.invoice_id=i.id and d.organization_id=i.organization_id
      where i.id=$1 and i.organization_id=$2`, fixture.invoice, org), [{
      invoice_number: '000001', supplier_name: fixture.supplier, currency_code: fixture.currency,
      total: fixture.total, original: fixture.original, original_filename: fixture.filename,
    }]);
  }
  await signIn(otherOwner);
  assert.equal(await scalar('select count(*)::int from invoices where organization_id=$1', org), 0);
  assert.equal(await scalar('select count(*)::int from documents where organization_id=$1', org), 0);

  // Separate synthetic exports: PGlite contains metadata, never file bytes.
  // Session claims here test SQL RLS after restore, not Supabase Auth/Storage.
  const root = await mkdtemp(join(tmpdir(), 'twinvault-local-restore-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'storage-export');
  const destination = join(root, 'restored-storage');
  await signIn(owner);
  const filesById = new Map([[document, Buffer.from('%PDF-1.4 synthetic legacy fixture')],
    [pair[0].original, await readFile(new URL('../../docs/fixtures/synthetic-invoice.png', import.meta.url))],
    [pair[1].original, await readFile(new URL('../../docs/fixtures/synthetic-usd-no-date.png', import.meta.url))]]);
  // The legacy fixture's metadata is retained; use a byte stream of the same size.
  filesById.set(document, Buffer.concat([filesById.get(document), Buffer.alloc(82 - filesById.get(document).length, 32)]));
  await db.exec('reset role');
  for (const [id, bytes] of filesById) {
    const key = await scalar('update documents set size_bytes=$2 where id=$1 returning storage_path', id, bytes.length);
    const file = join(source, key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
  // Test both the SQL state and the separate originals on fresh destinations.
  const metadata = await rows('select storage_path, size_bytes from documents');
  const sealed = await checkPrivateOriginals(source, metadata);
  assert.equal(sealed.ok, true);
  const dbArchive = join(root, 'db.tar.gz');
  await writeFile(dbArchive, new Uint8Array(await (await db.dumpDataDir('gzip')).arrayBuffer()), { mode: 0o600 });
  await cp(source, destination, { recursive: true, errorOnExist: true, force: false });
  const restored = await PGlite.create({
    loadDataDir: new Blob([new Uint8Array(await readFile(dbArchive))]),
    extensions: { pgcrypto },
  });
  t.after(() => restored.close());
  const sql = async (q, ...args) => (await restored.query(q, args)).rows;
  assert.equal((await checkPrivateOriginals(destination, await sql('select storage_path,size_bytes from documents'), sealed.digests)).ok, true);
  await restored.exec('set role authenticated');
  const setRestoredSubject = id => sql("select set_config('request.jwt.claim.sub', $1, false)", id);
  await setRestoredSubject(owner);
  const readable = await sql('select id,invoice_id,storage_path from documents where organization_id=$1', org);
  assert.equal(readable.length, 3);
  assert.equal(readable.find(row => row.id === document)?.invoice_id, invoice);
  const readOriginal = async id => {
    const [row] = await sql('select storage_path from documents where id=$1', id);
    return row ? readFile(join(destination, row.storage_path)) : null;
  };
  for (const fixture of pair) {
    assert.equal(readable.find(row => row.id === fixture.original)?.invoice_id, fixture.invoice);
    assert.deepEqual(await readOriginal(fixture.original), filesById.get(fixture.original));
  }
  assert.deepEqual(await sql('select quantity_on_hand::int as on_hand from inventory_stock_balances where organization_id=$1 and item_id=$2 and location_id=$3', org, item, receiving), [{ on_hand: 10 }]);
  await setRestoredSubject(otherOwner);
  assert.deepEqual(await sql('select id from invoices where id=$1', otherInvoice), [{ id: otherInvoice }]);
  assert.deepEqual(await sql('select id from invoices where organization_id=$1', org), []);
  for (const id of filesById.keys()) assert.equal(await readOriginal(id), null);
});
