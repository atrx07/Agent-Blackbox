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

test('opt-in server indexes only selected local recordings and returns the same sanitized timeline', async t => {
  const { mkdtemp, rm, readdir } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'blackbox-http-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  async function run(directory?: string, index?: string) {
    const app = await blackbox(directory, index);
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
    const addr = app.address();
    assert(addr && typeof addr !== 'string');
    const get = (path: string) => fetch(`http://127.0.0.1:${addr.port}${path}`);
    const res = await get('/api/sessions');
    const list: Recording[] = await res.json();
    assert.equal(res.headers.get('X-Blackbox-Index'), directory && index ? 'enabled' : 'off');
    assert.equal((await get('/api/sessions/demo')).headers.get('X-Blackbox-Index'), null);
    assert.equal((await get('/index.sqlite')).status, 404);
    const response = await get('/api/sessions/' + list[0].id);
    const body = await response.text();
    assert.doesNotMatch(body, /MASK_ME|index\.key|checkpoint|prefix|origin/);
    app.close();
    await once(app, 'close');
    return { body, mode: response.headers.get('X-Blackbox-Index') };
  }
  await run(undefined, dir);
  const normal = await run('tests');
  assert.deepEqual(await readdir(dir), []);
  assert.deepEqual(await run('tests', dir), { mode: 'initial', body: normal.body });
  assert.deepEqual(await run('tests', dir), { mode: 'hit', body: normal.body });
});
