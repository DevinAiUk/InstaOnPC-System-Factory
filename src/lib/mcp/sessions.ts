import {createFactoryServer} from './server';
import {FetchSseTransport} from './transport';
import {ToolError} from '../tools/services';
export class SessionManager {
  private readonly sessions=new Map<string,FetchSseTransport>();
  constructor(private readonly capacity=16,private readonly keepAlive?:(promise:Promise<void>)=>void){}
  async open(request:Request,sessionId:string) {
    if(this.sessions.size>=this.capacity)throw new ToolError(429,'session_limit','SSE session capacity reached.');
    const transport=new FetchSseTransport(sessionId,request.signal,()=>this.sessions.delete(sessionId),this.keepAlive);
    this.sessions.set(sessionId,transport);
    try {await createFactoryServer().connect(transport);}
    catch(error){await transport.close();throw error;}
    return new Response(transport.stream,{headers:{'Content-Type':'text/event-stream',
      'Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'}});
  }
  async message(request:Request,sessionId:string) {
    const transport=this.sessions.get(sessionId);
    if(!transport)throw new ToolError(404,'session_not_found','Reconnect to /api/mcp and initialize a new session.');
    return transport.receive(request);
  }
}
