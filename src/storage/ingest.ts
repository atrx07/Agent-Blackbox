import { createHash, createHmac, type Hash } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { resumeClaude, type ClaudeCheckpoint } from '../adapters/claude.js';
import { captureBatch, type CaptureCursor } from '../core/trace.js';

export interface Checkpoint {
  offset: number;
  prefix: string;
  cursor: CaptureCursor;
  saved: ClaudeCheckpoint;
}

// Byte positions, not JS string indices. Each read is bounded by the opening file size.
async function* chunks(file: FileHandle, start: number, end: number, blockSize: number) {
  for (let offset = start; offset < end;) {
    const buffer = Buffer.allocUnsafe(Math.min(end - offset, blockSize));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
    if (!bytesRead) throw new Error('Recording shortened during indexing');
    offset += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

// CR and LF are single-byte characters, including in UTF-8. Never decode half a code point.
async function* completeLines(
  input: AsyncIterable<Buffer>,
  progress: { offset: number; pending: Buffer[] },
  prefix: Hash,
) {
  for await (const chunk of input) {
    const end = Math.max(chunk.lastIndexOf(10), chunk.lastIndexOf(13)) + 1;
    if (end === 0) {
      progress.pending.push(chunk);
      continue;
    }
    const part = chunk.subarray(0, end);
    const complete = progress.pending.length ? Buffer.concat([...progress.pending, part]) : part;
    progress.pending = end === chunk.length ? [] : [chunk.subarray(end)];
    prefix.update(complete);
    progress.offset += complete.length;
    yield* complete.toString('utf8').split(/\r\n|[\r\n]/);
  }
}

/** Read only from a stable file handle. The caller validates metadata again before commit. */
export async function ingest(
  file: FileHandle,
  size: number,
  key: Uint8Array,
  previous?: Checkpoint,
  blockSize = 64 * 1024,
) {
  if (!Number.isSafeInteger(blockSize) || blockSize < 1) throw new RangeError('Invalid block size');
  // Snapshot a running hash at the old boundary, then continue the same hash over
  // the suffix. Only a keyed tag of the digest is persisted, never a raw file hash.
  let prefix = createHash('sha256');
  const prefixTag = () => createHmac('sha256', key).update('prefix:sha256\0')
    .update(prefix.copy().digest()).digest('base64url');
  let verifiedBytes = 0;
  // Size growth alone does not prove an append: the file could have been rewritten in place.
  if (previous && previous.offset <= size) {
    // The verification pass handles bytes only, so larger reads do not grow the line parser.
    for await (const bytes of chunks(file, 0, previous.offset, 1024 * 1024)) {
      prefix.update(bytes);
      verifiedBytes += bytes.length;
    }
    if (prefixTag() !== previous.prefix) {
      previous = undefined;
      prefix = createHash('sha256');
    }
  } else previous = undefined;

  const start = previous?.offset ?? 0;
  const progress = { offset: start, pending: [] as Buffer[] };
  const session = resumeClaude(key, previous?.saved);
  const lines = completeLines(chunks(file, start, size, blockSize), progress, prefix);
  const { events, cursor } = await captureBatch(session.adapter, lines, previous?.cursor);
  const checkpoint: Checkpoint = {
    offset: progress.offset,
    prefix: prefixTag(),
    cursor,
    saved: session.checkpoint(),
  };

  // Preserve normal EOF semantics (including a valid final row without a newline), but
  // never commit that row's lookup state. On append its bytes are reread from the source.
  const tail = progress.pending.length ? [Buffer.concat(progress.pending).toString('utf8')] : [];
  const provisional = await captureBatch(session.adapter, tail, cursor);
  return {
    checkpoint, events, tail: provisional.events, duration: provisional.cursor.duration,
    resumed: previous !== undefined, parsedBytes: size - start, verifiedBytes,
  };
}
