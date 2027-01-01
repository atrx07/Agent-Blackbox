import type { Activity, Timeline } from './timeline.js';
import type { EventId, TraceV1 } from './trace.js';

function targetKey(action: Activity) {
  const target = action.command ?? action.file;
  return target && `${action.tool}:${target}`;
}

/** Project only observations available through the given event, inclusive. Zero is the empty prefix. */
export function replay(trace: TraceV1, through?: EventId): Timeline {
  if (trace.schemaVersion !== 1) throw new Error('Unsupported trace version');
  const limit = through ?? trace.events.length;
  if (!Number.isInteger(limit) || limit < 0 || limit > trace.events.length) {
    throw new RangeError('Trace cursor out of bounds');
  }
  const events: Activity[] = [];
  const rows = new Map<EventId, number>();
  const failures = new Map<string, number>();
  let malformed = 0;

  for (let i = 0; i < limit; i++) {
    const event = trace.events[i];
    const { id, at } = event;
    switch (event.type) {
      case 'record.invalid':
        malformed++;
        break;
      case 'prompt':
      case 'assistant.message':
        rows.set(id, events.length);
        events.push({ at, kind: event.type === 'prompt' ? 'Prompt' : 'Assistant' });
        break;
      case 'tool.start': {
        const kind = { read: 'Read', edit: 'Edit', command: 'Command', other: 'Tool' } as const;
        const action: Activity = { kind: kind[event.operation], tool: event.tool, at };
        if (event.target !== undefined) {
          const ordinal = String(event.target).padStart(2, '0');
          if (event.operation === 'command') action.command = `Command ${ordinal}`;
          if (event.operation === 'read' || event.operation === 'edit') action.file = `File ${ordinal}`;
        }
        const key = targetKey(action);
        if (key && failures.has(key)) {
          action.retryOf = failures.get(key);
          failures.delete(key);
        }
        rows.set(id, events.length);
        events.push(action);
        break;
      }
      case 'tool.result': {
        if (event.callId === null) break; // An orphan is evidence, not a new timeline action.
        const row = rows.get(event.callId);
        if (row === undefined) break;
        const action = events[row];
        if (!action.tool || action.result) break;
        action.result = event.failed ? 'Failed' : 'Passed';
        action.duration = at - action.at;
        const key = targetKey(action);
        if (event.failed && key) failures.set(key, row);
        break;
      }
      case 'usage.snapshot': {
        const row = rows.get(event.activityId);
        // Snapshots for one response replace each other rather than charging twice.
        if (row !== undefined) events[row].usage = { ...event.usage };
        break;
      }
    }
  }
  const duration = through === undefined ? trace.duration : (trace.events[limit - 1]?.at ?? 0);
  return { events, duration, malformed };
}
