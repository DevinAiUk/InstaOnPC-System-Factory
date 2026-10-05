const fs = require('fs');
const path = 'src/middleware.ts';
let code = fs.readFileSync(path, 'utf8');
if (!code.includes('path.startsWith(\'/api/auth\')')) {
  code = code.replace(
    'return dashboardMiddleware(request);',
    'if (path.startsWith(\'/api/auth\')) return NextResponse.next();\n  return dashboardMiddleware(request);'
  );
  fs.writeFileSync(path, code);
  console.log('Fixed middleware');
} else {
  console.log('Middleware already fixed');
}
