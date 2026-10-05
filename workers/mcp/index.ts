import {z} from 'zod';
import {SessionManager} from '../../src/lib/mcp/sessions';
import {machineAuthorized,unauthorized} from '../../src/lib/tools/auth';
import {toolFailure} from '../../src/lib/tools/http';
import type {D1Database} from '@cloudflare/workers-types';
interface Env {DB:D1Database;FACTORY_API_KEY:string;OPENAI_API_KEY:string;OPENAI_MODEL?:string;}
/** One live MCP connection per named object, shared by GET and subsequent POSTs. */
export class FactoryMcpSession  {
  private readonly sessions:SessionManager;
  constructor(state:{waitUntil(promise:Promise<unknown>):void}, readonly env:Env) {
    this.sessions=new SessionManager(1,promise=>state.waitUntil(promise));
  }
  async fetch(request:Request):Promise<Response> {
    if(!await machineAuthorized(request))return unauthorized();
    try {
      const url=new URL(request.url);
      const origin=request.headers.get('origin');
      if(origin&&origin!==url.origin)return new Response('Forbidden',{status:403});
      const id=z.string().uuid().parse(url.searchParams.get('sessionId'));
      if(request.method==='GET'&&url.pathname==='/api/mcp')return await this.sessions.open(request,id);
      if(request.method==='POST'&&url.pathname==='/api/mcp/message')return await this.sessions.message(request,id);
      return new Response('Not found',{status:404});
    }catch(error){return toolFailure(error);}
  }
}
// This Worker supplies the class binding only; it has no public API.
export default {fetch:()=>new Response('Not found',{status:404})};
