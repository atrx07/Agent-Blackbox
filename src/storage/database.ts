import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { claude } from '../adapters/claude.js';
import type { TraceEvent, TraceV1 } from '../core/trace.js';
import type { Checkpoint, ingest } from './ingest.js';

// Bump the database version if the trace or adapter checkpoint changes incompatibly.
const applicationId = 0x41424258; // ABBX
const migrations = [
  `CREATE TABLE recordings (
    source TEXT PRIMARY KEY,
    revision TEXT NOT NULL,
    stamp TEXT NOT NULL,
    identity TEXT NOT NULL,
    size INTEGER NOT NULL,
    duration INTEGER NOT NULL,
    checkpoint TEXT NOT NULL,
    tail TEXT NOT NULL
  ) STRICT;
  CREATE TABLE blocks (
    source TEXT NOT NULL REFERENCES recordings(source) ON DELETE CASCADE,
    first_id INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (source, first_id)
  ) STRICT, WITHOUT ROWID;`,
];

interface Snapshot {
  revision: string;
  stamp: string;
  identity: string;
  size: number;
}

export class TraceDatabase {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA busy_timeout = 3000; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
      this.transaction(() => {
        const app = this.db.prepare('PRAGMA application_id').get()!.application_id;
        const version = Number(this.db.prepare('PRAGMA user_version').get()!.user_version);
        if (app === 0 && version === 0 && !this.db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
          this.db.exec(`PRAGMA application_id = ${applicationId}`);
        } else if (app !== applicationId || version < 1 || version > migrations.length) {
          throw new Error('Unsupported index database');
        }
        for (let i = version; i < migrations.length; i++) {
          this.db.exec(migrations[i]);
          this.db.exec(`PRAGMA user_version = ${i + 1}`);
        }
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private transaction<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  lookup(source: string): Snapshot | undefined {
    const row = this.db.prepare('SELECT revision, stamp, identity, size FROM recordings WHERE source = ?').get(source);
    if (!row) return;
    return { revision: String(row.revision), stamp: String(row.stamp), identity: String(row.identity), size: Number(row.size) };
  }

  checkpoint(source: string, revision: string): Checkpoint {
    const row = this.db.prepare('SELECT checkpoint FROM recordings WHERE source = ? AND revision = ?').get(source, revision);
    if (!row) throw new Error('Index changed during capture');
    return JSON.parse(String(row.checkpoint));
  }

  // Commit the new blocks, provisional tail and cursor together. No I/O awaits in the transaction.
  commit(source: string, revision: string | undefined, metadata: Omit<Snapshot, 'revision'>,
    delta: Awaited<ReturnType<typeof ingest>>) {
    return this.transaction(() => {
      if (revision !== this.lookup(source)?.revision) throw new Error('Index changed during capture');
      if (!delta.resumed) this.db.prepare('DELETE FROM recordings WHERE source = ?').run(source);
      const next = randomUUID();
      this.db.prepare(`INSERT INTO recordings(source, revision, stamp, identity, size, duration, checkpoint, tail)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source) DO UPDATE SET revision=excluded.revision, stamp=excluded.stamp,
        identity=excluded.identity, size=excluded.size, duration=excluded.duration,
        checkpoint=excluded.checkpoint, tail=excluded.tail`)
        .run(source, next, metadata.stamp, metadata.identity, metadata.size, delta.duration,
          JSON.stringify(delta.checkpoint), JSON.stringify(delta.tail));
      const insert = this.db.prepare('INSERT INTO blocks(source, first_id, payload) VALUES (?, ?, ?)');
      for (let i = 0; i < delta.events.length; i += 512) {
        insert.run(source, delta.events[i].id, JSON.stringify(delta.events.slice(i, i + 512)));
      }
      return next;
    });
  }

  trace(source: string, revision: string): TraceV1 {
    // A single read transaction prevents mixing blocks with a different revision's tail.
    this.db.exec('BEGIN');
    try {
      const row = this.db.prepare('SELECT duration, tail FROM recordings WHERE source = ? AND revision = ?').get(source, revision);
      if (!row) throw new Error('Index changed during playback');
      const events: TraceEvent[] = [];
      const blocks = this.db.prepare('SELECT payload FROM blocks WHERE source = ? ORDER BY first_id');
      for (const block of blocks.iterate(source)) events.push(...JSON.parse(String(block.payload)));
      for (const event of JSON.parse(String(row.tail))) events.push(event);
      return { schemaVersion: 1, provider: claude.provider, duration: Number(row.duration), events };
    } finally {
      this.db.exec('COMMIT');
    }
  }

  clear() {
    this.db.exec('DELETE FROM recordings; VACUUM;');
  }

  close() { this.db.close(); }
}
