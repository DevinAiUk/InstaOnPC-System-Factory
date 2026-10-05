const fs = require('fs');

const loginPath = 'src/app/login/page.tsx';
let login = fs.readFileSync(loginPath, 'utf8');
login = login.replace(/setError\(signUpError\.message\);/g, 'setError(signUpError.message || "Sign up failed");');
login = login.replace(/setError\(signInError\.message\);/g, 'setError(signInError.message || "Sign in failed");');
fs.writeFileSync(loginPath, login);

const authPath = 'src/lib/auth.ts';
let auth = fs.readFileSync(authPath, 'utf8');
auth = auth.replace(/baseUrl: process\.env\.NEXT_PUBLIC_NEON_AUTH_URL,/g, 'baseUrl: process.env.NEXT_PUBLIC_NEON_AUTH_URL || "",');
fs.writeFileSync(authPath, auth);

const validPath = 'src/lib/factory/validation.ts';
let valid = fs.readFileSync(validPath, 'utf8');
valid = valid.replace(/socials: z\.record\(z\.string\(\)\.max\(1000\)\)\.optional\(\),/g, 'socials: z.record(z.string(), z.string().max(1000)).optional(),');
fs.writeFileSync(validPath, valid);

console.log('Fixed');
