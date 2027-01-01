import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capture, type Adapter } from '../src/core/trace.js';
import { replay } from '../src/core/replay.js';
import { analyze } from '../src/core/analysis.js';

const synthetic: Adapter = {
  provider: 'synthetic',
  async read(_, recorder) {
    const usage = { input: 30, output: 1, cached: 0, created: 0, hourly: 0, model: 'unknown' };
    const command = { type: 'tool.start', operation: 'command', tool: 'Shell', target: 1 } as const;
    recorder.advance(5000);
    const activityId = recorder.emit({ type: 'assistant.message' });
    recorder.emit({ type: 'usage.snapshot', activityId, usage });
    recorder.advance(6000);
    const callId = recorder.emit(command);
    recorder.advance(5500);
    recorder.emit(command); // Same target, already running before the failure.
    recorder.advance(8000);
    recorder.emit({ type: 'tool.result', callId, failed: true });
    recorder.emit({ type: 'usage.snapshot', activityId, usage: { ...usage, output: 7 } });
    recorder.emit(command);
    recorder.emit({ type: 'record.invalid' });
  },
};

test('prefix replay hides later failures, retries, usage corrections and diagnostics', async () => {
  const trace = await capture(synthetic, []);
  const original = structuredClone(trace);
  assert.deepEqual(replay(trace, 0), { duration: 0, events: [], malformed: 0 });
  const before = replay(trace, 4);
  assert.equal(before.duration, 1000);
  assert.equal(before.events[1].result, undefined);
  assert.equal(before.events[1].duration, undefined);
  assert.equal(before.malformed, 0);
  assert.equal(analyze(before).total, 31);
  const after = replay(trace);
  assert.equal(after.events[1].duration, 2000);
  assert.equal(after.events[2].retryOf, undefined);
  assert.equal(after.events[3].retryOf, 1);
  assert.equal(analyze(after).total, 37);
  assert.equal(after.malformed, 1);
  after.events[0].usage!.input = 9000;
  assert.deepEqual(trace, original);
  assert.deepEqual(replay(trace, 4), before);
});

test('unknown versions and impossible cursors are rejected', async () => {
  const trace = await capture(synthetic, []);
  for (const cursor of [-1, 1.5, 99, NaN]) assert.throws(() => replay(trace, cursor), RangeError);
  assert.throws(() => replay({ ...trace, schemaVersion: 2 as 1 }), /Unsupported trace version/);
});
