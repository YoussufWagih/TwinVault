import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, rmdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkPrivateOriginals } from '../../scripts/check-private-originals.mjs';

test('verify a separate original-file export and detect restore mismatches', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'twinvault-synthetic-restore-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = await readFile(new URL('../../docs/fixtures/synthetic-invoice.png', import.meta.url));
  const key = 'test-workspace/test-owner/synthetic-invoice.png';
  const original = join(root, 'original', key);
  const restored = join(root, 'restored', key);
  const metadata = [{ storage_path: key, size_bytes: fixture.length }];
  for (const file of [original, restored]) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, fixture);
  }
  const sealed = await checkPrivateOriginals(join(root, 'original'), metadata);
  assert.equal(sealed.ok, true);
  assert.equal((await checkPrivateOriginals(join(root, 'restored'), metadata, sealed.digests)).ok, true);
  const changed = Buffer.from(fixture);
  changed[changed.length - 1] ^= 1;
  await writeFile(restored, changed);
  assert.equal((await checkPrivateOriginals(join(root, 'restored'), metadata, sealed.digests)).counts.wrongDigest, 1);
  await writeFile(restored, fixture.subarray(1));
  assert.equal((await checkPrivateOriginals(join(root, 'restored'), metadata)).counts.wrongSize, 1);
  await rm(restored);
  await writeFile(join(root, 'restored', 'untracked'), fixture);
  try {
    await symlink(original, restored);
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    // Windows may restrict file symlinks. A junction to the original directory
    // must also be rejected, even though following it would find the exact file.
    await rmdir(dirname(restored));
    await symlink(dirname(original), dirname(restored), 'junction');
  }
  const incomplete = await checkPrivateOriginals(join(root, 'restored'), metadata);
  assert.deepEqual(incomplete.counts, { documents: 1, files: 1, missing: 1, extra: 1, unsafe: 1, wrongSize: 0, wrongDigest: 0 });
  assert.equal(incomplete.ok, false);
  await assert.rejects(checkPrivateOriginals(join(root, 'original'), [{ storage_path: '../invoice.png', size_bytes: 20 }]), /Invalid/);
});
