const fs = require('fs');
const content = fs.readFileSync('src/components/BotTrading.tsx', 'utf8');
const regex = /useEffect\(\s*\(\)\s*=>\s*\{[\s\S]*?\}\s*,\s*\[(.*?)\]\s*\)/g;
let match;
while ((match = regex.exec(content)) !== null) {
  if (match[0].includes('setScannerPage')) console.log(match[0]);
}
