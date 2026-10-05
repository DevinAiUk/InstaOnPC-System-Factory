import {lookupInput} from '@/lib/tools/schemas';
import {lookupBusiness} from '@/lib/tools/services';
import {postTool} from '@/lib/tools/http';
export const dynamic='force-dynamic';
export const POST=postTool(lookupInput,lookupBusiness);
