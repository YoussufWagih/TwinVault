import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import express from 'express';
import router from '../src/routes/documents.js';
import { createDocumentUpload, finishDocumentUpload } from '../../src/lib/documentUpload.js';

const organization = '00000000-0000-4000-8000-000000000001';
const user = '00000000-0000-4000-8000-000000000002';
const otherUser = '00000000-0000-4000-8000-000000000003';
const documentId = '00000000-0000-4000-8000-000000000004';
const makeAttempt = file => createDocumentUpload(file, organization, user, 'test-upload-id');

test('after registration commits but its response is lost, retry uses one upload and same register key', async t => {
  const bytes = await readFile(new URL('../../docs/fixtures/synthetic-invoice.png', import.meta.url));
  const attempt = makeAttempt(new File([bytes], 'test-invoice.png', { type: 'image/png' }));
  const objects = new Map();
  const rows = new Map();
  const selections = [];
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: req.get('x-test-user') };
    req.supabase = {
      from(table) {
        assert.equal(table, 'documents');
        return {
          insert(row) {
            return { select: () => ({ single: () => {
              if (rows.has(row.storage_path)) return { error: { code: '23505' } };
              const created = { id: documentId, ...row };
              rows.set(row.storage_path, created);
              return { data: created };
            } }) };
          },
          select() {
            const filters = {};
            const query = {
              eq(key, value) {
                filters[key] = value;
                return query;
              },
              maybeSingle() {
                selections.push(filters);
                return { data: Array.from(rows.values()).find(row => Object.entries(filters)
                  .every(([key, value]) => row[key] === value)) ?? null };
              },
              single() {
                return { data: Array.from(rows.values()).find(row => row.id === filters.id) };
              },
            };
            return query;
          },
        };
      },
      storage: { from: () => ({ createSignedUrl: async path => {
        assert.equal(path, attempt.storagePath);
        return { data: { signedUrl: origin + '/synthetic-original' } };
      } }) },
    };
    next();
  });
  app.get('/synthetic-original', (req, res) => res.send(objects.get(attempt.storagePath)));
  app.use('/documents', router);
  const server = createServer(app).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (body, caller = user) => fetch(origin + '/documents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-user': caller },
    body: JSON.stringify(body),
  });
  const requests = [];
  const options = {
    upload: async (path, file, options) => {
      assert.equal(objects.size, 0);
      assert.deepEqual(options, { contentType: 'image/png', upsert: false });
      objects.set(path, Buffer.from(await file.arrayBuffer()));
      return {};
    },
    register: async body => {
      requests.push(body);
      const result = await post(body);
      if (requests.length === 1) {
        assert.equal(result.status, 201);
        await result.arrayBuffer();
        throw new TypeError('Connection interrupted before the browser received the result');
      }
      assert.equal(result.status, 200);
      return result.json();
    },
  };

  await assert.rejects(finishDocumentUpload(attempt, options), /Connection interrupted/);
  assert.equal(rows.size, 1);
  assert.deepEqual(objects.get(attempt.storagePath), bytes);
  const document = await finishDocumentUpload(attempt, options);
  assert.equal(document.id, documentId);
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(selections, [{ organization_id: organization, uploaded_by: user, storage_path: attempt.storagePath }]);
  assert.equal(rows.size, 1);
  assert.equal(objects.size, 1);
  assert.equal((await post({ ...requests[0], sizeBytes: bytes.length + 1 })).status, 409);
  assert.equal((await post(requests[0], otherUser)).status, 400);
  assert.equal(rows.size, 1);
  const download = await fetch(origin + '/documents/' + document.id + '/download', {
    headers: { 'x-test-user': user },
  });
  assert.equal(download.status, 200);
  const { signedUrl } = await download.json();
  assert.deepEqual(Buffer.from(await (await fetch(signedUrl)).arrayBuffer()), bytes);
});

test('after an interrupted storage response, a retry recognizes an existing exact key without overwriting it', async () => {
  const attempt = makeAttempt(new File(['fixture'], 'test..png', { type: 'image/png' }));
  let uploads = 0;
  let registrations = 0;
  const options = {
    upload: async (path, file, { upsert }) => {
      assert.equal(path, attempt.storagePath);
      assert.equal(file, attempt.file);
      assert.equal(upsert, false);
      assert.equal(path.includes('..'), false);
      if (++uploads === 1) throw new TypeError('network lost');
      return { error: { code: 'ResourceAlreadyExists', status: 400 } };
    },
    register: async () => {
      registrations++;
      return { document: { id: documentId } };
    },
  };
  await assert.rejects(finishDocumentUpload(attempt, options), /network lost/);
  assert.equal(registrations, 0);
  assert.equal((await finishDocumentUpload(attempt, options)).id, documentId);
  assert.equal(uploads, 2);
  assert.equal(registrations, 1);
});

test('explicit storage rejection stops registration, and a registration error preserves the file for retry', async () => {
  const file = new File(['fixture'], 'test.png', { type: 'image/png' });
  const attempt = makeAttempt(file);
  await assert.rejects(finishDocumentUpload(attempt, {
    upload: async () => ({ error: new Error('File not allowed') }),
    register: () => assert.fail('Rejected upload must not register a document'),
  }), /File not allowed/);

  const original = Buffer.from(await file.arrayBuffer());
  let stored;
  await assert.rejects(finishDocumentUpload(attempt, {
    upload: async (path, file) => {
      stored = Buffer.from(await file.arrayBuffer());
      return {};
    },
    register: async () => { throw new Error('Registration rejected'); },
  }), /Registration rejected/);
  assert.deepEqual(stored, original);

  await assert.rejects(finishDocumentUpload(attempt, {
    upload: () => assert.fail('Retry must not upload again'),
    register: async () => ({}),
  }), /not confirmed/);
});
