import {NextResponse,type NextRequest,type NextFetchEvent} from 'next/server';
import {auth} from '@/lib/auth';
import {machineAuthorized,unauthorized} from '@/lib/tools/auth';
const dashboardMiddleware=auth.middleware({loginUrl:'/login'});
export default async function middleware(request:NextRequest, _event?:NextFetchEvent) {
  const path=request.nextUrl.pathname;
  if(path==='/api/tools'||path.startsWith('/api/tools/')||path==='/api/mcp'||path.startsWith('/api/mcp/'))
    return await machineAuthorized(request)?NextResponse.next():unauthorized();
  if (path.startsWith('/api/auth')) return NextResponse.next();
  return dashboardMiddleware(request);
}
export const config={matcher:['/((?!_next/static|_next/image|favicon.ico).*)']};
