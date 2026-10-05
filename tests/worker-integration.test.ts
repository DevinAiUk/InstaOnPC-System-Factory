import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {SSEClientTransport} from '@modelcontextprotocol/sdk/client/sse.js';
import {emptyLead} from '../src/lib/campaign/model';

test('Worker gateway routes SSE sessions to Durable Objects and reads D1 campaign history',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'factory-mcp-test-'));
 const bundle=join(directory,'worker.mjs');
 await build({entryPoints:['tests/fixtures/mcp-worker.ts'],outfile:bundle,bundle:true,format:'esm',platform:'browser',
  target:'es2022',external:['cloudflare:workers','node:*'],logLevel:'silent'});
 const key='local-integration-key-'.repeat(3);
 const worker=new Miniflare({modules:true,modulesRoot:directory,scriptPath:bundle,compatibilityDate:'2026-05-15',
  compatibilityFlags:['nodejs_compat','nodejs_compat_populate_process_env'],port:0,host:'127.0.0.1',
  bindings:{FACTORY_API_KEY:key},d1Databases:{DB:'factory-test'},
  durableObjects:{FACTORY_MCP:{className:'FactoryMcpSession',useSQLite:true}}});
 const headers={authorization:'Bearer '+key,'content-type':'application/json'};
 const assessmentId=crypto.randomUUID(), campaignId=crypto.randomUUID();
 const campaign={id:campaignId,lead:{...emptyLead,businessName:'Fictional test business'},analysis:{
  strategy:'Test draft',strengths:[],technicalGaps:[],serviceGaps:[],outreachEmail:'Draft',voiceScript:'Draft',reviewSentiments:[],evidenceNotes:[]},
  createdAt:'2026-10-04T12:00:00.000Z',mode:'sample'};
 const score={score:1,rationale:'Fixture only'};
 const assessment={id:assessmentId,lead:campaign.lead,scorecard:{urgency:score,value:score,feasibility:score,evidence:score,readiness:score,fit:score,missingInformation:[]},
  total:20,createdAt:campaign.createdAt,rubricVersion:'six-point-v1',status:'needs-human-review'};
 const client=new Client({name:'worker-test',version:'1.0.0'});
 try {
  const origin=await worker.ready;
  assert.equal((await worker.dispatchFetch(new URL('/api/mcp',origin))).status,401);
  const fixture=await worker.dispatchFetch(new URL('/fixture',origin),{method:'POST',headers,body:JSON.stringify([
   {id:campaignId,kind:'assessment',payload:campaign},
   {id:assessmentId,kind:'tool-lead-assessment',payload:assessment},
   {id:'tools-campaign:'+assessmentId,kind:'tool-campaign-result',payload:campaign},
  ])});assert.equal(fixture.status,200);
  const rest=await worker.dispatchFetch(new URL('/api/tools/list-campaigns?limit=1',origin),{headers});
  assert.equal(rest.status,200);assert.equal((await rest.json() as {history:{id:string}[]}).history[0].id,campaignId);
  await client.connect(new SSEClientTransport(new URL('/api/mcp',origin),{requestInit:{headers}}));
  assert.equal((await client.listTools()).tools.length,4);
  const result=await client.callTool({name:'get_campaign_history',arguments:{limit:1}});
  assert.equal(result.isError,undefined);
  assert.ok(Array.isArray(result.content));
  const text=result.content[0];assert.equal(text.type,'text');
  assert.equal(JSON.parse(text.text as string).history[0].id,campaignId);
  const replay=await client.callTool({name:'generate_campaign',arguments:{assessmentId}});
  assert.equal(replay.isError,undefined);assert.ok(Array.isArray(replay.content));
  assert.equal(JSON.parse(replay.content[0].text as string).replayed,true);
  const unknown=await worker.dispatchFetch(new URL('/api/mcp/message?sessionId='+crypto.randomUUID(),origin),{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'})});
  assert.equal(unknown.status,404);
 } finally {await client.close();await worker.dispose();await rm(directory,{recursive:true,force:true});}
});
