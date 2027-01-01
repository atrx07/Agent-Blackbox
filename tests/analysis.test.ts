import {test} from 'node:test';
import assert from 'node:assert/strict';
import {example} from '../src/demo.js';
import {analyze,estimate} from '../src/core/analysis.js';
import {report} from '../web/export.js';

test('separates context from cumulative tokens and accounts for cache tiers',()=>{
  const usage={model:'opus-5-6',input:100,output:20,cached:1000,created:150,hourly:50};
  const a=analyze({duration:10,malformed:0,events:[{at:0,kind:'Assistant',usage},{at:10,kind:'Assistant',usage}]});
  assert.equal(a.total,2540);
  assert.equal(a.points[1].context,1250);
  assert.equal(estimate(usage),.0019);
});
test('detects all three demo patterns and builds ordered file history',async()=>{
  const a=analyze(await example());
  assert.deepEqual(a.insights.map(i=>i.indices.length),[10,2,3]);
  assert.deepEqual(a.history[0],['validation.ts',[3,9,10,13,15]]);
  assert.equal(a.errors,2);
});
test('rebuilds reports without even synthetic text or target names',async()=>{
  const t=await example();
  t.events[0].demoText='<script>MASK_ME</script>';
  t.events[3].file='MASK_ME';
  const html=report(t,true);
  assert.doesNotMatch(html,/checkout|\.tsx?|npm|MASK_ME|script>|https?:/i);
  assert.match(html,/retry of #7/);
  assert.match(html,/SYNTHETIC DEMO/);
});
