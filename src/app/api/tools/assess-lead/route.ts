import {assessInput} from '@/lib/tools/schemas';
import {assessLead} from '@/lib/tools/services';
import {postTool} from '@/lib/tools/http';
export const dynamic='force-dynamic';
export const POST=postTool(assessInput,assessLead);
