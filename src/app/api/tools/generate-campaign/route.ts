import {campaignInput} from '@/lib/tools/schemas';
import {generateCampaign} from '@/lib/tools/services';
import {postTool} from '@/lib/tools/http';
export const dynamic='force-dynamic';
export const POST=postTool(campaignInput,generateCampaign);
