const fs = require('fs');
const content = fs.readFileSync('src/components/BotTrading.tsx', 'utf8');
const regex = /useEffect\(\s*\(\)\s*=>\s*\{[\s\S]*?\}\s*\)/g;
let match;
while ((match = regex.exec(content)) !== null) {
  console.log(`Found at index ${match.index}`);
  console.log(match[0].slice(0, 100)); // print first 100 chars
  console.log('---');
}
