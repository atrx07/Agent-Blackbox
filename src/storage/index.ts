import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync, type BigIntStats } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import type { TraceV1 } from '../core/trace.js';
import { TraceDatabase } from './database.js';
import { ingest } from './ingest.js';

interface IndexedTrace {
  trace: TraceV1;
  mode: 'hit' | 'initial' | 'append' | 'rebuild';
  parsedBytes: number;
  verifiedBytes: number;
}

function fingerprint(stat: BigIntStats) {
  if (!stat.isFile() || stat.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Unsupported recording');
  const identity = `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
  return { identity, size: Number(stat.size), stamp: `${identity}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}` };
}

/** One private index directory per user, separate from the recordings and web assets. */
export class SessionIndex {
  private readonly db: TraceDatabase;
  private readonly key: Buffer;
  private readonly pending = new Map<string, Promise<IndexedTrace>>();

  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!lstatSync(directory).isDirectory()) throw new Error('Invalid index directory');
    const keyPath = join(directory, 'index.key');
    const database = join(directory, 'index.sqlite');
    if (!existsSync(keyPath) && !existsSync(database)) {
      writeFileSync(keyPath, randomBytes(32), { flag: 'wx', mode: 0o600 });
    }
    if (!lstatSync(keyPath).isFile()) throw new Error('Invalid index key');
    this.key = readFileSync(keyPath);
    if (this.key.length !== 32) throw new Error('Invalid index key');
    if (!existsSync(database)) writeFileSync(database, '', { flag: 'wx', mode: 0o600 });
    if (!lstatSync(database).isFile()) throw new Error('Invalid database');
    this.db = new TraceDatabase(database);
  }

  load(path: string): Promise<IndexedTrace> {
    const source = createHmac('sha256', this.key).update('path\0').update(path, 'utf16le').digest('base64url');
    const pending = this.pending.get(source);
    if (pending) return pending;
    const task = this.refresh(path, source).finally(() => this.pending.delete(source));
    this.pending.set(source, task);
    return task;
  }

  private async refresh(path: string, source: string): Promise<IndexedTrace> {
    const metadata = fingerprint(await lstat(path, { bigint: true }));
    const old = this.db.lookup(source);
    if (old?.stamp === metadata.stamp) {
      return { mode: 'hit', trace: this.db.trace(source, old.revision), parsedBytes: 0, verifiedBytes: 0 };
    }
    const file = await open(path, 'r');
    try {
      if (fingerprint(await file.stat({ bigint: true })).stamp !== metadata.stamp) {
        throw new Error('Recording replaced before capture');
      }
      const previous = old && metadata.identity === old.identity && metadata.size > old.size
        ? this.db.checkpoint(source, old.revision) : undefined;
      const key = createHmac('sha256', this.key).update('recording\0').update(source).digest();
      const delta = await ingest(file, metadata.size, key, previous);
      if (fingerprint(await lstat(path, { bigint: true })).stamp !== metadata.stamp) {
        throw new Error('Recording changed during capture');
      }
      const revision = this.db.commit(source, old?.revision, metadata, delta);
      return {
        mode: !old ? 'initial' : delta.resumed ? 'append' : 'rebuild',
        trace: this.db.trace(source, revision),
        parsedBytes: delta.parsedBytes,
        verifiedBytes: delta.verifiedBytes,
      };
    } finally {
      await file.close();
    }
  }

  clear() {
    if (this.pending.size) throw new Error('Index is in use');
    this.db.clear();
  }

  close() { this.db.close(); }
}
