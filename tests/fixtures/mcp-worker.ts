// Local integration harness only. Never deploy this fixture or its seed endpoint.
import {env} from 'cloudflare:workers';
import {FactoryMcpSession} from '../../workers/mcp/index';
import {mcpGateway} from '../../src/lib/mcp/gateway';
import {machineAuthorized,unauthorized} from '../../src/lib/tools/auth';
import {initialize} from '../../src/lib/campaign/storage';
import {POST as generate} from '../../src/app/api/tools/generate-campaign/route';
import {GET as history} from '../../src/app/api/tools/list-campaigns/route';
export {FactoryMcpSession};
export default {async fetch(request:Request) {
 const url=new URL(request.url);
 if(!await machineAuthorized(request))return unauthorized();
 if(url.pathname==='/fixture'){
  const db=await initialize();
  const values=await request.json() as {id:string;kind:string;payload:unknown}[];
  await db.batch(values.map(value=>db.prepare('INSERT INTO factory_documents(id,kind,payload,updated_at) VALUES(?,?,?,?)')
   .bind(value.id,value.kind,JSON.stringify(value.payload),'2026-10-04T12:00:00.000Z')));
  return Response.json({ok:true,db:!!env.DB});
 }
 if(url.pathname==='/api/tools/generate-campaign')return generate(request);
 if(url.pathname==='/api/tools/list-campaigns')return history(request);
 return mcpGateway(request);
}};
