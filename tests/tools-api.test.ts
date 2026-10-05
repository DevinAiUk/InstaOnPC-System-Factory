import {test} from 'node:test';
import assert from 'node:assert/strict';
import {machineAuthorized} from '../src/lib/tools/auth';
import {readJson} from '../src/lib/tools/http';
import {POST as assess} from '../src/app/api/tools/assess-lead/route';
import {POST as lookup} from '../src/app/api/tools/lookup-business/route';
import {POST as campaign} from '../src/app/api/tools/generate-campaign/route';
import {GET as history} from '../src/app/api/tools/list-campaigns/route';
import {GET as connect} from '../src/app/api/mcp/route';
import {POST as message} from '../src/app/api/mcp/message/route';
import {assessmentSchema} from '../src/lib/tools/schemas';
const key='test-factory-key-'.repeat(3);
process.env.FACTORY_API_KEY=key;
function req(path:string,payload:unknown,token:string=key) {
 return new Request('http://localhost'+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(payload)});
}
test('auth fails closed for missing server key, weak key, missing and incorrect bearer',async()=>{
 const old=process.env.FACTORY_API_KEY;
 try {
  for(const configured of [undefined,'weak',' '+key]){
   if(configured===undefined)delete process.env.FACTORY_API_KEY;else process.env.FACTORY_API_KEY=configured;
   assert.equal(await machineAuthorized(req('/api/tools/assess-lead',{},key)),false);
  }
  process.env.FACTORY_API_KEY=key;
  assert.equal(await machineAuthorized(new Request('http://localhost')),false);
  assert.equal(await machineAuthorized(req('/',{},'wrong')),false);
  assert.equal(await machineAuthorized(req('/',{},key)),true);
 }finally{process.env.FACTORY_API_KEY=old;}
});
test('all six endpoints require bearer before parsing or accessing services',async()=>{
 for(const handler of [assess,lookup,campaign,history,connect,message]){
  const response=await handler(new Request('http://localhost/api/tools/example'));
  assert.equal(response.status,401);
  assert.equal(response.headers.get('www-authenticate'),'Bearer realm="InstaOnPC Factory"');
 }
});
test('strict input validation precedes AI and storage',async()=>{
 assert.equal((await assess(req('/api/tools/assess-lead',{lead:{businessName:'Acme'},unexpected:true}))).status,400);
 assert.equal((await lookup(req('/api/tools/lookup-business',{name:'A',city:'Tampa'}))).status,400);
 assert.equal((await campaign(req('/api/tools/generate-campaign',{assessmentId:'bad-id'}))).status,400);
 assert.equal((await assess(req('/api/tools/assess-lead',{lead:{businessName:'Acme'},context:'Bearer '+key}))).status,400);
});
test('JSON parser rejects malformed, oversized and non-JSON bodies',async()=>{
 const response=await assess(new Request('http://localhost/api/tools/assess-lead',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:'{broken'}));
 assert.equal(response.status,400);
 const huge=await assess(req('/api/tools/assess-lead',{lead:{businessName:'Acme'},context:'x'.repeat(70000)}));
 assert.equal(huge.status,413);
 await assert.rejects(readJson(new Request('http://localhost',{method:'POST',body:'{}'})),/Content-Type/);
});
test('history rejects invalid, duplicate and unknown query arguments',async()=>{
 for(const query of ['limit=101','offset=-1','limit=2&limit=3','other=1']) {
  const response=await history(new Request('http://localhost/api/tools/list-campaigns?'+query,{headers:{authorization:'Bearer '+key}}));
  assert.equal(response.status,400);
 }
});
test('MCP rejects cross-origin requests and missing persistent session configuration',async()=>{
 delete process.env.FACTORY_MCP_SESSION_MODE;
 assert.equal((await connect(new Request('http://localhost/api/mcp',{headers:{authorization:'Bearer '+key,origin:'https://evil.example'}}))).status,403);
 const response=await connect(new Request('http://localhost/api/mcp',{headers:{authorization:'Bearer '+key}}));
 assert.equal(response.status,503);
 assert.equal((await response.json()).code,'mcp_binding_missing');
});
test('scorecard schema rejects out-of-range scores',()=>{
 assert.equal(assessmentSchema.safeParse({scorecard:{urgency:{score:6,rationale:'invalid'}}}).success,false);
});
