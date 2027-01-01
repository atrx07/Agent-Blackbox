import type { Usage } from './timeline.js';

/** A one-based sequence number, meaningful only within this trace. */
export type EventId = number;
export type Lines = Iterable<string> | AsyncIterable<string>;

/** Only sanitized observations belong here. Relationships such as retries are derived later. */
export type Observation =
  | { type: 'prompt' }
  | { type: 'assistant.message' }
  | {
      type: 'tool.start';
      operation: 'read' | 'edit' | 'command' | 'other';
      tool: string;
      target?: number; // File or command ordinal, never the input value.
    }
  | { type: 'tool.result'; callId: EventId | null; failed: boolean }
  | { type: 'usage.snapshot'; activityId: EventId; usage: Usage }
  | { type: 'record.invalid' };

export type TraceEvent = Readonly<Observation & { id: EventId; at: number }>;

export interface TraceV1 {
  readonly schemaVersion: 1;
  readonly provider: string;
  readonly events: readonly TraceEvent[];
  readonly duration: number;
}

export interface Recorder {
  /** Epoch milliseconds. Missing or backwards timestamps leave the clock unchanged. */
  advance(timestamp: number): void;
  emit(observation: Observation): EventId;
}

export interface Adapter {
  readonly provider: string;
  read(lines: Lines, recorder: Recorder): Promise<void>;
}

/** Internal continuation metadata. The absolute clock origin never belongs in a trace. */
export interface CaptureCursor {
  origin?: number;
  duration: number;
  count: number;
}

/** Resume only alongside the corresponding adapter checkpoint, at a complete line boundary. */
export async function captureBatch(
  adapter: Adapter,
  lines: Lines,
  previous: CaptureCursor = { duration: 0, count: 0 },
) {
  const events: TraceEvent[] = [];
  let { origin, duration, count } = previous;
  await adapter.read(lines, {
    advance(timestamp) {
      if (!Number.isSafeInteger(timestamp)) return;
      origin ??= timestamp;
      duration = Math.max(duration, timestamp - origin);
    },
    emit(observation) {
      const id = ++count;
      events.push({ ...observation, id, at: duration });
      return id;
    },
  });
  return { events, cursor: { origin, duration, count } };
}

/** All identifiers and timestamps in the resulting log are trace-local. */
export async function capture(adapter: Adapter, lines: Lines): Promise<TraceV1> {
  const { events, cursor } = await captureBatch(adapter, lines);
  return { schemaVersion: 1, provider: adapter.provider, events, duration: cursor.duration };
}
