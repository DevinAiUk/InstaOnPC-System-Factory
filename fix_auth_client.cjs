const fs = require('fs');
const path = 'src/lib/auth-client.ts';
let code = fs.readFileSync(path, 'utf8');
code = code.replace(/createAuthClient\(\s*process\.env\.NEXT_PUBLIC_NEON_AUTH_URL!\s*\)/, 'createAuthClient("/api/auth")');
fs.writeFileSync(path, code);
console.log('Fixed auth client');
