import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseClaude} from '../src/claude.js';
import {example} from '../src/demo.js';

const fixture = (await readFile('tests/fixtures/synthetic.jsonl','utf8')).split('\n');
test('joins parallel tool results by id, links retries and preserves durations',async()=>{
  const {events,duration,malformed}=await parseClaude(fixture);
  assert.deepEqual(events.map(e=>e.kind),['Prompt','Assistant','Read','Command','Edit','Command','Tool']);
  assert.equal(events[2].result,'Passed');
  assert.equal(events[3].result,'Failed');
  assert.equal(events[3].duration,4000);
  assert.equal(events[5].retryOf,3);
  assert.equal(events[5].result,'Passed');
  assert.equal(events[2].file,events[4].file);
  assert.equal(events[4].result,undefined);
  assert.equal(duration,10000);
  assert.equal(malformed,1);
});
test('uses the last usage snapshot per response and excludes arbitrary input',async()=>{
  const trace=await parseClaude(fixture);
  assert.doesNotMatch(JSON.stringify(trace),/MASK_ME/);
  assert.deepEqual(trace.events.flatMap(e=>e.usage ? [e.usage.output] : []),[5,0]);
  assert.equal(trace.events.at(-1)?.tool,'Other tool');
});
test('tolerates empty or unrecognized records',async()=>{
  const trace=await parseClaude(['null','{}','{"type":"user","message":{"content":[null]}}']);
  assert.deepEqual(trace.events,[]);
  assert.equal((await example()).events.length,27);
});
