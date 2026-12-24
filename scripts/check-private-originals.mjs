import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, lstat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Runs offline. Read only an approved, unpacked export (not a network endpoint).
// Report counts, not names, digests, customer data or storage paths.
export async function checkPrivateOriginals(root, rows, digestManifest) {
  if (!Array.isArray(rows) || !(await lstat(root)).isDirectory()) throw new Error('Invalid input');
  const expected = new Map();
  for (const row of rows) {
    const key = row?.storage_path;
    const bytes = Number(row?.size_bytes);
    if (typeof key !== 'string' || key.includes('\\') || key.includes('\0')
      || key.split('/').some(part => !part || part === '.' || part === '..')
      || !Number.isSafeInteger(bytes) || bytes <= 0 || expected.has(key)) {
      throw new Error('Invalid or duplicate document metadata');
    }
    expected.set(key, bytes);
  }
  const verifying = digestManifest !== undefined;
  if (verifying && (Array.isArray(digestManifest) || !digestManifest
    || typeof digestManifest !== 'object' || Object.keys(digestManifest).length !== expected.size
    || [...expected.keys()].some(key => !Object.hasOwn(digestManifest, key)
      || !/^[0-9a-f]{64}$/.test(digestManifest[key])))) throw new Error('Invalid digest manifest');

  const counts = { documents: expected.size, files: 0, missing: 0, extra: 0, unsafe: 0, wrongSize: 0, wrongDigest: 0 };
  const digests = Object.create(null);
  const seen = new Set();
  async function walk(prefix = '') {
    for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
      const key = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isDirectory()) { await walk(key); continue; }
      if (!entry.isFile()) { counts.unsafe++; continue; }
      counts.files++;
      if (!expected.has(key)) { counts.extra++; continue; }
      const file = join(root, key);
      seen.add(key);
      const info = await lstat(file);
      if (!info.isFile()) { counts.unsafe++; continue; }
      if (info.size !== expected.get(key)) { counts.wrongSize++; continue; }
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      digests[key] = hash.digest('hex');
      if (verifying && digests[key] !== digestManifest[key]) counts.wrongDigest++;
    }
  }
  await walk();
  counts.missing = expected.size - seen.size;
  const ok = ['missing', 'extra', 'unsafe', 'wrongSize', 'wrongDigest'].every(key => counts[key] === 0);
  return { counts, digests, ok };
}

async function main() {
  const [mode, root, metadata, manifest, ...extra] = process.argv.slice(2);
  if (!['seal', 'verify'].includes(mode) || !root || !metadata || !manifest || extra.length) {
    console.error('Usage: node scripts/check-private-originals.mjs seal|verify DIRECTORY DOCUMENTS_JSON DIGESTS_JSON');
    process.exitCode = 2;
    return;
  }
  const load = async file => JSON.parse(await readFile(file, 'utf8'));
  const result = await checkPrivateOriginals(root, await load(metadata), mode === 'verify' ? await load(manifest) : undefined);
  if (mode === 'seal' && result.ok) await writeFile(manifest, JSON.stringify(result.digests, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  console.log(JSON.stringify({ mode, ok: result.ok, ...result.counts }));
  if (!result.ok) process.exitCode = 1;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(() => { console.error('Backup inventory check could not run. Check the arguments, private files, and permissions.'); process.exitCode = 2; });
}
