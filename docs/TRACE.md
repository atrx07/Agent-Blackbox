# Blackbox Core: trace v1

A **trace** is an ordered log of observations for one recording. A **timeline** is a view of that log. Separating them lets a consumer ask what was known at an earlier point without exposing a future command result or counting two versions of one response's usage.

## Try it without the web server

Run `npm run build` after installing the development dependencies. Start `node --input-type=module` with the following on standard input from the checkout root (or put it in a local `.mjs` file there). This example reads only the synthetic fixture.

```js
import { readFile } from 'node:fs/promises';
import { claude } from './dist/src/adapters/claude.js';
import { capture, replay, analyze } from './dist/src/core/index.js';

const lines = (await readFile('tests/fixtures/synthetic.jsonl', 'utf8')).split('\n');
const trace = await capture(claude, lines);
const before = analyze(replay(trace, 6));
const after = analyze(replay(trace, 7));
console.log({ before: before.errors, after: after.errors }); // { before: 0, after: 1 }
```

Event 7 resolves the second of two parallel calls. At that point the first is still pending. See the [complete synthetic log](../tests/fixtures/claude-v1.golden.json). These numbers are observation IDs, **not** the row numbers in the browser. The current browser scrubber selects rows in a fully resolved timeline; it does not request historical projections.

## Contract

The TypeScript contract lives in [`src/core/trace.ts`](../src/core/trace.ts). `capture(adapter, lines)` accepts a synchronous or asynchronous iterable of **complete lines**; the caller handles decoding and line splitting. The recorder assigns the following fields:

- `schemaVersion: 1` identifies this event format independently of the application version.
- `provider` is a developer-defined adapter label. It is not taken from transcript text.
- `duration` is elapsed milliseconds at the last accepted clock update, including updates with no new visible activity.
- `events` are in emission order. Each has a consecutive one-based `id` and relative milliseconds `at`. Equal times are allowed. Missing, invalid or backwards updates do not rewind the clock. The first valid timestamp establishes the origin. No absolute date is included.

| Observation | Payload | Projection |
| --- | --- | --- |
| `prompt` | None | Prompt row, no message content |
| `assistant.message` | None | Assistant row, also used as an anchor for usage-only responses |
| `tool.start` | Operation (`read`, `edit`, `command`, `other`), allowlisted tool label, optional ordinal target | One row, unresolved until a matching result arrives |
| `tool.result` | `callId` pointing to a start, or `null` for an orphan; `failed` flag | First matching result sets outcome and elapsed tool time; orphans do not fabricate calls |
| `usage.snapshot` | `activityId` and token counters with a normalized model label | Replaces the usage attached to that response's first activity; never add successive snapshots |
| `record.invalid` | None | Increments the malformed-line count without storing the line or exception |

File and command ordinals start at 1 in separate namespaces. Reads and edits of one file share an ordinal. All IDs and aliases are local to one capture and have no cross-session meaning. Appending complete records preserves existing IDs if the prefix and adapter behavior are unchanged. Editing an earlier record can renumber later events.

`replay(trace, id)` derives a fresh timeline through **and including** `id`. Zero selects the empty prefix. Omit `id` to use all events and the full recording duration. `retryOf` is a zero-based timeline row index, derived only after a matching failure. `analyze(timeline)` computes usage, costs, file histories and findings. Projection is linear in the selected prefix; the current capture path retains the full normalized log in memory. The [optional local index](INDEX.md) checkpoints ingestion, not projected replay state.

## Adapter and evolution rules

Adapters are trusted application code, not plugins loaded from a trace. They must discard arbitrary strings and retain raw identifiers only in temporary lookup tables. Indexed captures persist recording-scoped keyed tags instead. The recorder assigns IDs and time; it does **not** sanitize arbitrary adapter payloads. No demo annotations, original paths or raw command contents belong in a trace. Never expose a generic file or arbitrary trace import endpoint using these TypeScript types as runtime validation.

For a new adapter, implement `Adapter.read`, supply a synthetic fixture and manually reviewed expected log, and register both in [`tests/adapters.test.ts`](../tests/adapters.test.ts). Include split responses, parallel results, malformed input and private marker strings. Exercise each provider's unsupported fields explicitly. Do not treat missing usage as measured zero.

An incompatible change to event meaning, ordering, references or required fields needs a new schema version and explicit conversion tests. Preserve existing golden examples. The current reducer rejects unknown versions; this is an internal contract, not a validated portable import format. The loopback API still returns the compact timeline and never serves the source observation log.
