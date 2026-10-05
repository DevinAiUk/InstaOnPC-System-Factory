import {z} from 'zod';
import {machineAuthorized,unauthorized} from './auth';
import {rejectSecrets,ToolError} from './services';
export async function readJson(request:Request):Promise<unknown> {
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    throw new ToolError(415,'unsupported_media_type','Use Content-Type: application/json.');
  if(!request.body) throw new ToolError(400,'invalid_json','A JSON request body is required.');
  const reader=request.body.getReader();const decoder=new TextDecoder();let length=0,text='';
  try {for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;
    if(length>65536){await reader.cancel();throw new ToolError(413,'body_too_large','Request body exceeds 64 KiB.');}
    text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
  finally {reader.releaseLock();}
  try{return JSON.parse(text) as unknown;}catch{throw new ToolError(400,'invalid_json','Invalid JSON.');}
}
export function toolFailure(error:unknown):Response {
  if(error instanceof z.ZodError) return Response.json({error:'Invalid arguments',code:'validation_error',
    issues:error.issues.map(issue=>({path:issue.path.join('.'),message:issue.message}))},{status:400,headers:{'Cache-Control':'no-store'}});
  if(error instanceof ToolError) return Response.json({error:error.message,code:error.code},{status:error.status,headers:{'Cache-Control':'no-store'}});
  // Do not expose provider exceptions, SQL, credentials or lead text.
  return Response.json({error:'Factory service unavailable. Check server configuration and retry.',code:'service_unavailable'},
    {status:503,headers:{'Cache-Control':'no-store'}});
}
export function postTool<S extends z.ZodType>(schema:S,execute:(input:z.output<S>)=>Promise<unknown>) {
  return async(request:Request):Promise<Response>=>{
    if(!await machineAuthorized(request)) return unauthorized();
    try {const input=schema.parse(await readJson(request));rejectSecrets(input);
      return Response.json(await execute(input),{headers:{'Cache-Control':'no-store'}});
    } catch(error){return toolFailure(error);}
  };
}
