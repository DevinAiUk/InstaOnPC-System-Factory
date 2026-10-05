import {z} from 'zod';
import {machineAuthorized,unauthorized} from '../tools/auth';
import {ToolError} from '../tools/services';
import {toolFailure} from '../tools/http';
import {SessionManager} from './sessions';
type Namespace={idFromName(name:string):unknown;get(id:unknown):{fetch(request:Request):Promise<Response>}};
const globalState=globalThis as typeof globalThis & {factoryMcpSessions?:SessionManager};
async function namespace():Promise<Namespace|undefined> {
  try {const {env}=await import('cloudflare:workers');return (env as unknown as {FACTORY_MCP?:Namespace}).FACTORY_MCP;}
  catch{return undefined;}
}
export async function mcpGateway(request:Request):Promise<Response> {
  if(!await machineAuthorized(request))return unauthorized();
  try {
    const origin=request.headers.get('origin');
    if(origin&&origin!==new URL(request.url).origin)throw new ToolError(403,'origin_forbidden','Cross-origin browser access is disabled.');
    const sessionId=request.method==='GET'?crypto.randomUUID():z.string().uuid().parse(new URL(request.url).searchParams.get('sessionId'));
    const binding=await namespace();
    if(binding){
      const url=new URL(request.url);url.searchParams.set('sessionId',sessionId);
      return binding.get(binding.idFromName(sessionId)).fetch(new Request(url,request));
    }
    // Explicit opt-in only: never silently use isolate-local state on Cloudflare.
    if(process.env.FACTORY_MCP_SESSION_MODE!=='single-instance'||process.env.FACTORY_HOST==='sites')
      throw new ToolError(503,'mcp_binding_missing','Configure the FACTORY_MCP Durable Object binding, or use single-instance mode on a single Node server.');
    const sessions=globalState.factoryMcpSessions??=new SessionManager();
    return request.method==='GET'?sessions.open(request,sessionId):sessions.message(request,sessionId);
  }catch(error){return toolFailure(error);}
}
