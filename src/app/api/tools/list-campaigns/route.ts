import {machineAuthorized,unauthorized} from '@/lib/tools/auth';
import {historyInput} from '@/lib/tools/schemas';
import {getCampaignHistory,ToolError} from '@/lib/tools/services';
import {toolFailure} from '@/lib/tools/http';
export const dynamic='force-dynamic';
export async function GET(request:Request) {
  if(!await machineAuthorized(request))return unauthorized();
  try {
    const params=new URL(request.url).searchParams;
    for(const key of params.keys())if(!['limit','offset'].includes(key)||params.getAll(key).length!==1)
      throw new ToolError(400,'invalid_query','Use one limit and one offset parameter only.');
    const input=historyInput.parse({limit:params.has('limit')?Number(params.get('limit')):undefined,
      offset:params.has('offset')?Number(params.get('offset')):undefined});
    return Response.json(await getCampaignHistory(input),{headers:{'Cache-Control':'no-store'}});
  }catch(error){return toolFailure(error);}
}
