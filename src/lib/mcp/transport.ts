import type {Transport} from '@modelcontextprotocol/sdk/shared/transport.js';
import {JSONRPCMessageSchema,type JSONRPCMessage,type RequestId} from '@modelcontextprotocol/sdk/types.js';
import {readJson} from '../tools/http';
import {ToolError} from '../tools/services';
/** Fetch-native legacy HTTP+SSE transport. SDK SSEServerTransport requires Node ServerResponse. */
export class FetchSseTransport implements Transport {
  onclose?:()=>void;
  onerror?:(error:Error)=>void;
  onmessage?:Transport['onmessage'];
  readonly stream:ReadableStream<Uint8Array>;
  private controller!:ReadableStreamDefaultController<Uint8Array>;
  private closed=false;
  private started=false;
  private heartbeat?:ReturnType<typeof setInterval>;
  private expiry?:ReturnType<typeof setTimeout>;
  private readonly pending=new Map<RequestId,()=>void>();
  private readonly encoder=new TextEncoder();
  private readonly abort=()=>{void this.close();};
  constructor(readonly sessionId:string,private readonly signal:AbortSignal,private readonly dispose:()=>void, private readonly keepAlive?:(promise:Promise<void>)=>void) {
    this.stream=new ReadableStream({start:controller=>{this.controller=controller;},cancel:()=>this.close()});
  }
  async start() {
    if(this.started)throw new Error('Transport already started.');
    this.started=true;
    if(this.signal.aborted){await this.close();throw new Error('Connection aborted.');}
    this.signal.addEventListener('abort',this.abort,{once:true});
    this.emit('endpoint','/api/mcp/message?sessionId='+this.sessionId);
    this.heartbeat=setInterval(()=>{if(!this.closed)this.enqueue(': heartbeat\n\n');},15000);
    // Bounded lifetime prevents indefinite idle sessions. Clients reconnect and reinitialize.
    this.expiry=setTimeout(()=>{void this.close();},30*60*1000);
  }
  private enqueue(text:string) {
    if(this.closed)return;
    // Bound slow-reader memory usage; clients must reconnect if they stop reading.
    if((this.controller.desiredSize??0)<-128){void this.close();return;}
    this.controller.enqueue(this.encoder.encode(text));
  }
  private emit(event:string,data:string){this.enqueue(`event: ${event}\ndata: ${data}\n\n`);}
  async send(message:JSONRPCMessage) {
    if(this.closed)throw new Error('SSE session closed.');
    if('id' in message&&message.id!==undefined&&!('method' in message)){this.pending.get(message.id)?.();this.pending.delete(message.id);}
    this.emit('message',JSON.stringify(message));
  }
  async receive(request:Request) {
    if(this.closed)throw new ToolError(404,'session_not_found','Reconnect to /api/mcp and initialize a new session.');
    const message=JSONRPCMessageSchema.parse(await readJson(request));
    if('method' in message&&'id' in message){
      if(this.pending.has(message.id))throw new ToolError(409,'duplicate_request','Request ID is already in progress.');
      if(this.pending.size>=8)throw new ToolError(429,'too_many_requests','At most eight requests may be in progress per session.');
      const completion=new Promise<void>(resolve=>this.pending.set(message.id,resolve));
      this.keepAlive?.(completion);
    }
    this.onmessage?.(message);
    return new Response(null,{status:202,headers:{'Cache-Control':'no-store'}});
  }
  async close() {
    if(this.closed)return;
    this.closed=true;clearInterval(this.heartbeat);clearTimeout(this.expiry);
    this.signal.removeEventListener('abort',this.abort);for(const finish of this.pending.values())finish();this.pending.clear();
    try{this.controller.close();}catch{/* The reader may already be canceled. */}
    this.dispose();this.onclose?.();
  }
}
