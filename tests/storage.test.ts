import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFile, mkdtemp, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { claude } from '../src/adapters/claude.js';
import { capture } from '../src/core/trace.js';
import { SessionIndex } from '../src/storage/index.js';
import { ingest } from '../src/storage/ingest.js';

const fixture = (await readFile('tests/fixtures/synthetic.jsonl', 'utf8')).trimEnd().replaceAll('\r\n', '\n');
const prompt = JSON.stringify({ type: 'user', message: { content: 'MASK_ME 👋' } });
const reference = (text: string) => capture(claude, text.split(/\r\n|[\r\n]/));

async function sandbox(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'blackbox-synthetic-'));
  const path = join(dir, 'MASK_ME.jsonl');
  const database = join(dir, 'index.sqlite');
  let index = new SessionIndex(dir);
  t.after(async () => {
    index.close();
    await rm(dir, { recursive: true, force: true });
  });
  return {
    dir, path, database,
    load: () => index.load(path),
    restart() { index.close(); index = new SessionIndex(dir); },
    clear() { index.clear(); },
  };
}

test('cold capture and warm reopen agree with a clean parse without storing marker text', async t => {
  const s = await sandbox(t);
  await writeFile(s.path, fixture);
  const expected = await reference(fixture);
  const first = await s.load();
  assert.equal(first.mode, 'initial');
  assert.deepEqual(first.trace, expected);
  s.restart();
  const warm = await s.load();
  assert.deepEqual(warm, { mode: 'hit', parsedBytes: 0, verifiedBytes: 0, trace: expected });
  const bytes = await readFile(s.database);
  assert.equal(bytes.includes('MASK_ME'), false);
  assert.equal(bytes.includes(Buffer.from(s.dir)), false);
  assert.equal(bytes.includes(await readFile(join(s.dir, 'index.key'))), false);
  s.clear();
  assert.equal((await s.load()).mode, 'initial');
  assert.equal(await readFile(s.path, 'utf8'), fixture);
});

test('append replaces an incomplete UTF-8 tail and does not commit it twice', async t => {
  const s = await sandbox(t);
  const prefix = fixture + '\r\n';
  const encoded = Buffer.from(prompt);
  const split = encoded.indexOf('👋') + 2;
  await writeFile(s.path, Buffer.concat([Buffer.from(prefix), encoded.subarray(0, split)]));
  const partial = await s.load();
  assert.equal(partial.trace.events.at(-1)?.type, 'record.invalid');
  s.restart();
  await appendFile(s.path, encoded.subarray(split));
  const updated = await s.load();
  assert.equal(updated.mode, 'append');
  assert.equal(updated.verifiedBytes, Buffer.byteLength(prefix));
  assert.equal(updated.parsedBytes, encoded.length);
  assert.deepEqual(updated.trace, await reference(prefix + prompt));
  await appendFile(s.path, '\r\n' + prompt + '\n');
  assert.deepEqual((await s.load()).trace, await reference(prefix + prompt + '\r\n' + prompt));
});

test('arbitrary byte blocks preserve complete-line offsets, split CRLF and multibyte text', async t => {
  const s = await sandbox(t);
  const text = [prompt, fixture, prompt, ''].join('\r\n');
  await writeFile(s.path, text);
  const expected = await reference(text);
  const file = await open(s.path);
  try {
    for (const size of [1, 2, 3, 7, 127, 65536]) {
      const batch = await ingest(file, Buffer.byteLength(text), randomBytes(32), undefined, size);
      assert.deepEqual(batch.events, expected.events);
      assert.deepEqual(batch.tail, []);
      assert.equal(batch.checkpoint.offset, Buffer.byteLength(text));
    }
  } finally { await file.close(); }
});

test('truncation, rotation and a longer rewrite on the same inode rebuild stale events', async t => {
  const s = await sandbox(t);
  await writeFile(s.path, fixture + '\n');
  await s.load();
  await writeFile(s.path, prompt + '\n');
  assert.equal((await s.load()).mode, 'rebuild');
  await writeFile(s.path, fixture + '\n');
  const rewrite = await s.load();
  assert.equal(rewrite.mode, 'rebuild');
  assert.deepEqual(rewrite.trace, await reference(fixture));
  await rename(s.path, join(s.dir, 'rotated'));
  await writeFile(s.path, fixture + '\n' + prompt);
  const rotated = await s.load();
  assert.equal(rotated.mode, 'rebuild');
  assert.deepEqual(rotated.trace, await reference(fixture + '\n' + prompt));
  await writeFile(s.path, '');
  assert.deepEqual((await s.load()).trace, await reference(''));
});

test('an interrupted SQLite write rolls back both cursor and blocks, including after restart', async t => {
  const s = await sandbox(t);
  await writeFile(s.path, prompt + '\n');
  await s.load();
  await appendFile(s.path, fixture + '\n');
  const db = new DatabaseSync(s.database);
  try {
    db.exec(`CREATE TRIGGER interrupt BEFORE INSERT ON blocks BEGIN SELECT RAISE(ABORT, 'synthetic interrupt'); END;`);
    await assert.rejects(s.load(), /synthetic interrupt/);
    assert.equal(db.prepare('SELECT size FROM recordings').get()?.size, Buffer.byteLength(prompt + '\n'));
    db.exec('DROP TRIGGER interrupt');
  } finally { db.close(); }
  s.restart();
  const recovered = await s.load();
  assert.equal(recovered.mode, 'append');
  assert.deepEqual(recovered.trace, await reference(prompt + '\n' + fixture));
});

test('concurrent reads share a capture and large recordings span multiple ordered blocks', async t => {
  const s = await sandbox(t);
  const text = (prompt + '\n').repeat(1030);
  await writeFile(s.path, text);
  const a = s.load();
  assert.equal(a, s.load());
  assert.deepEqual((await a).trace, await reference(text));
  s.restart();
  assert.equal((await s.load()).trace.events.length, 1030);
});

test('unknown schema versions fail closed instead of rewriting a newer database', async t => {
  const s = await sandbox(t);
  const db = new DatabaseSync(s.database);
  try {
    db.exec('PRAGMA user_version = 999');
    assert.throws(() => new SessionIndex(s.dir), /Unsupported index database/);
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 999);
  } finally { db.close(); }
});
