import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {SSEClientTransport} from '@modelcontextprotocol/sdk/client/sse.js';
import {createServer} from 'node:http';
import {SessionManager} from '../src/lib/mcp/sessions';
import {FetchSseTransport} from '../src/lib/mcp/transport';
import {toolFailure} from '../src/lib/tools/http';

test('official SDK client initializes, lists four tools, pings and calls over real HTTP+SSE',async()=>{
 const manager=new SessionManager(1);const sessionId=crypto.randomUUID();
 const abort=new AbortController();
 const http=createServer(async(incoming,outgoing)=>{
  try {
   const url=new URL(incoming.url??'/',`http://${incoming.headers.host}`);
   let raw='';for await(const chunk of incoming)raw+=chunk;
   const request=new Request(url,{method:incoming.method,headers:{'content-type':'application/json'},
    ...(incoming.method==='POST'?{body:raw}:{}),signal:abort.signal});
   const response=incoming.method==='GET'?await manager.open(request,sessionId):await manager.message(request,url.searchParams.get('sessionId')??'');
   outgoing.writeHead(response.status,Object.fromEntries(response.headers));
   if(response.body){const reader=response.body.getReader();outgoing.on('close',()=>{void reader.cancel();});
    for(;;){const {done,value}=await reader.read();if(done)break;outgoing.write(value);}}
   outgoing.end();
  }catch(error){const response=toolFailure(error);outgoing.writeHead(response.status);outgoing.end(await response.text());}
 });
 await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
 const address=http.address();assert.ok(address&&typeof address!=='string');
 const client=new Client({name:'factory-test',version:'1.0.0'});
 const transport=new SSEClientTransport(new URL(`http://127.0.0.1:${address.port}/api/mcp`));
 try {
  await client.connect(transport);
  const tools=await client.listTools();
  assert.deepEqual(tools.tools.map(tool=>tool.name),['lookup_business','assess_lead','generate_campaign','get_campaign_history']);
  for(const tool of tools.tools){assert.ok((tool.description?.length??0)>250);assert.ok(tool.inputSchema.properties);}
  await client.ping();
  const result=await client.callTool({name:'generate_campaign',arguments:{assessmentId:'invalid'}});
  assert.equal(result.isError,true);
  const unknown=await client.callTool({name:'unknown',arguments:{}});
  assert.equal(unknown.isError,true);
 }finally{await client.close();abort.abort();http.closeAllConnections();await new Promise<void>(resolve=>http.close(()=>resolve()));}
});
test('SSE cleanup removes closed sessions and permits a new connection',async()=>{
 const manager=new SessionManager(1);const id=crypto.randomUUID();
 const response=await manager.open(new Request('http://localhost/api/mcp'),id);
 const reader=response.body!.getReader();
 const chunk=await reader.read();assert.match(new TextDecoder().decode(chunk.value),/event: endpoint/);
 await reader.cancel();
 await assert.rejects(manager.message(new Request('http://localhost/api/mcp/message'),id),/Reconnect/);
 const next=await manager.open(new Request('http://localhost/api/mcp'),crypto.randomUUID());
 await next.body!.cancel();
});
test('SSE rejects malformed JSON-RPC and bounds concurrent requests',async()=>{
 const transport=new FetchSseTransport(crypto.randomUUID(),new AbortController().signal,()=>{});
 await transport.start();transport.onmessage=()=>{};
 const message=(payload:unknown)=>new Request('http://localhost',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
 try {
  await assert.rejects(transport.receive(message({jsonrpc:'1.0',method:'ping'})));
  for(let id=0;id<8;id++)await transport.receive(message({jsonrpc:'2.0',id,method:'ping'}));
  await assert.rejects(transport.receive(message({jsonrpc:'2.0',id:0,method:'ping'})),/already in progress/);
  await assert.rejects(transport.receive(message({jsonrpc:'2.0',id:9,method:'ping'})),/eight requests/);
  await transport.send({jsonrpc:'2.0',id:0,result:{}});
  assert.equal((await transport.receive(message({jsonrpc:'2.0',id:9,method:'ping'}))).status,202);
 }finally{await transport.close();}
});
