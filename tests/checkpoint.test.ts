import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { claude, resumeClaude } from '../src/adapters/claude.js';
import { capture, captureBatch } from '../src/core/trace.js';

const lines = (await readFile('tests/fixtures/synthetic.jsonl', 'utf8')).split(/\r?\n/);

test('resume at every line boundary preserves identity, elapsed time, results and response links', async () => {
  const expected = await capture(claude, lines);
  const key = randomBytes(32);
  for (let i = 0; i <= lines.length; i++) {
    const first = resumeClaude(key);
    const batch = await captureBatch(first.adapter, lines.slice(0, i));
    const serialized = JSON.stringify({ cursor: batch.cursor, saved: first.checkpoint() });
    assert.doesNotMatch(serialized, /MASK_ME|"same"|"m1"/);
    const { saved, cursor } = JSON.parse(serialized);
    const second = resumeClaude(key, saved);
    const rest = await captureBatch(second.adapter, lines.slice(i), cursor);
    assert.deepEqual([...batch.events, ...rest.events], expected.events);
    assert.equal(rest.cursor.duration, expected.duration);
    assert.equal(rest.cursor.count, expected.events.length);
  }
});

test('lookup keys are scoped to their recording and domain', async () => {
  const row = JSON.stringify({ type:'assistant', uuid:'MASK_ME', message:{ id:'MASK_ME', content:[
    { type:'tool_use', id:'MASK_ME', name:'Read', input:{ file_path:'MASK_ME' } },
    { type:'tool_use', name:'Bash', input:{ command:'MASK_ME' } },
  ] } });
  async function tags() {
    const session = resumeClaude(randomBytes(32));
    await captureBatch(session.adapter, [row]);
    const { files, commands, calls, responses, seen } = session.checkpoint();
    return [files[0][0], commands[0][0], calls[0][0], responses[0][0], seen[0]];
  }
  assert.equal(new Set([...await tags(), ...await tags()]).size, 10);
});
