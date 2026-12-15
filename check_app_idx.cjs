const fs = require('fs');
const content = fs.readFileSync('src/App.tsx', 'utf8');
const idx = 104525;
const line = content.substring(0, idx).split('\n').length;
console.log('App.tsx line for index 104525:', line);
