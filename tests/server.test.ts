import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {blackbox} from '../src/server.js';
import type {Recording} from '../src/model.js';

test('serves nested fixtures by opaque id and rejects foreign origins and non-routes',async t=>{
  const app=await blackbox('tests');
  app.listen(0,'127.0.0.1');
  t.after(()=>app.close());
  await once(app,'listening');
  const address=app.address();
  assert(address && typeof address !== 'string');
  const base=`http://127.0.0.1:${address.port}`;
  const list:Recording[]=await (await fetch(base+'/api/sessions')).json();
  assert.equal(list.length,2);
  assert.doesNotMatch(JSON.stringify(list),/fixtures|synthetic.jsonl/);
  const response=await fetch(base+'/api/sessions/'+list[0].id);
  assert.equal(response.status,200);
  assert.doesNotMatch(await response.text(),/MASK_ME/);
  assert.equal((await fetch(base+'/api/sessions',{headers:{origin:'https://example.invalid'}})).status,403);
  assert.equal((await fetch(base+'/src/server.ts')).status,404);
  assert.equal((await fetch(base+'/api/sessions/demo')).status,200);
});
