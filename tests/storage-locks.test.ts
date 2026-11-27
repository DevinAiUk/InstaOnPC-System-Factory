import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as storage from '../src/lib/campaign/storage';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('a hosted Sites runtime fails closed when its D1 binding is absent', () => {
  assert.throws(() => storage.sitesDatabaseAvailable({}, true), /database binding is unavailable/i);
  assert.equal(storage.sitesDatabaseAvailable({}, false), false);
  assert.equal(storage.sitesDatabaseAvailable({ DB: {} }, true), true);
});

test('D1 lock survives worker interruption, expires, and can be reacquired; rate limits persist', async () => {
  const directory=await mkdtemp(join(tmpdir(),'factory-lock-gate-'));
  const bundle=join(directory,'worker.mjs');
  await build({stdin:{contents:`
    import {acquire,release,rateLimit} from './src/lib/campaign/storage';
    export default {async fetch(request) {
      const {action,id,limit}=await request.json();
      try {
        if(action==='acquire') return Response.json({acquired:await acquire(id)});
        if(action==='release') {await release(id); return Response.json({released:true});}
        await rateLimit(id,limit); return Response.json({accepted:true});
      } catch {return Response.json({error:'limit reached'},{status:429});}
    }};`,resolveDir:process.cwd(),loader:'ts'},outfile:bundle,bundle:true,format:'esm',platform:'browser',
    target:'es2022',external:['cloudflare:workers','node:*'],logLevel:'silent'});
  const options={modules:true,modulesRoot:directory,scriptPath:bundle,compatibilityDate:'2026-05-15',
    compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'lock-test'},d1Persist:join(directory,'d1')};
  let worker=new Miniflare(options);
  const call=(action:string,id:string,limit?:number)=>worker.dispatchFetch('http://localhost/test',{
    method:'POST',body:JSON.stringify({action,id,limit})});
  try {
    assert.deepEqual(await (await call('acquire','dispatch-test')).json(),{acquired:true});
    assert.deepEqual(await (await call('acquire','dispatch-test')).json(),{acquired:false});
    // Stop the runtime while it owns the lock, deliberately without release().
    await worker.dispose();
    worker=new Miniflare(options);
    assert.deepEqual(await (await call('acquire','dispatch-test')).json(),{acquired:false});
    const db=await worker.getD1Database('DB');
    const row=await db.prepare('SELECT expires FROM factory_locks WHERE id=?').bind('dispatch-test').first<{expires:number}>();
    assert.ok(row && row.expires>Date.now() && row.expires<=Date.now()+120_000);
    // Advance the stored expiry instead of waiting two minutes; exercise the actual SQL predicate.
    await db.prepare('UPDATE factory_locks SET expires=? WHERE id=?').bind(Date.now()-1,'dispatch-test').run();
    assert.deepEqual(await (await call('acquire','dispatch-test')).json(),{acquired:true});
    await call('release','dispatch-test');
    assert.equal(await db.prepare('SELECT id FROM factory_locks WHERE id=?').bind('dispatch-test').first(),null);
    for (const [bucket,limit] of [['chat',60],['lookup',20],['generation',100],['webhook',60]] as const) {
      const hour=Math.floor(Date.now()/3600000), id=bucket+':'+hour;
      // Put the real counter at the boundary and run the real rateLimit operation twice.
      await db.prepare('INSERT INTO factory_limits(id,count) VALUES(?,?)').bind(id,limit-1).run();
      assert.equal((await call('limit',bucket,limit)).status,200);
      assert.equal((await call('limit',bucket,limit)).status,429);
      assert.equal((await db.prepare('SELECT count FROM factory_limits WHERE id=?').bind(id).first<{count:number}>())?.count,limit+1);
    }
  } finally {await worker.dispose();await rm(directory,{recursive:true,force:true});}
});
