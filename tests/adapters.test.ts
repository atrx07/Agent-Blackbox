import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { claude } from '../src/adapters/claude.js';
import { analyze, capture, replay, type Adapter } from '../src/core/index.js';

function contract(adapter: Adapter, fixture: string, golden: string) {
  test(`${adapter.provider}: capture matches the reviewed v1 trace for batch and streamed lines`, async () => {
    const lines = (await readFile(fixture, 'utf8')).split(/\r?\n/);
    const expected = JSON.parse(await readFile(golden, 'utf8'));
    const batch = await capture(adapter, lines);
    const stream = createInterface({ input: createReadStream(fixture, { highWaterMark: 7 }), crlfDelay: Infinity });
    const streamed = await capture(adapter, stream);
    assert.doesNotMatch(JSON.stringify(batch), /MASK_ME/);
    assert.deepEqual(batch, expected);
    assert.deepEqual(streamed, batch);
    assert.deepEqual(await capture(adapter, lines), batch);
    assert.deepEqual(analyze(replay(streamed)), analyze(replay(batch)));
    assert.deepEqual(await capture(adapter, []), {
      provider: adapter.provider, schemaVersion: 1, events: [], duration: 0,
    });
  });
}

contract(claude, 'tests/fixtures/synthetic.jsonl', 'tests/fixtures/claude-v1.golden.json');

test('a historical cursor between parallel results resolves just the completed call', async () => {
  const lines = (await readFile('tests/fixtures/synthetic.jsonl', 'utf8')).split('\n');
  const log = await capture(claude, lines);
  assert.equal(analyze(replay(log, 5)).total, 11);
  const middle = replay(log, 7);
  assert.equal(middle.events[2].result, undefined);
  assert.equal(middle.events[3].result, 'Failed');
  assert.equal(analyze(middle).total, 45);
  assert.equal(analyze(replay(log)).total, 47);
});

test('late usage attaches to the original response; unmatched results stay anonymous', async () => {
  const rows = [
    { type: 'assistant', message: { id: 'MASK_ME', content: 'MASK_ME' } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'MASK_ME', content: 'MASK_ME' }] } },
    { type: 'assistant', message: { id: 'MASK_ME', usage: { output_tokens: 20 } } },
  ];
  const log = await capture(claude, rows.map(row => JSON.stringify(row)));
  assert.doesNotMatch(JSON.stringify(log), /MASK_ME/);
  assert.deepEqual(log.events[1], { id: 2, at: 0, type: 'tool.result', callId: null, failed: false });
  assert.equal(replay(log, 2).events[0].usage, undefined);
  assert.equal(replay(log).events.length, 1);
  assert.equal(replay(log).events[0].usage?.output, 20);
});
