const fs = require('fs');
const path = 'src/app/login/page.tsx';
let login = fs.readFileSync(path, 'utf8');
login = login.replace(/router\.push\("\/"\);/g, 'window.location.href = "/";');
fs.writeFileSync(path, login);
console.log('Fixed login redirect');
