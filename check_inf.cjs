const fs = require('fs');
const content = fs.readFileSync('src/components/FuturesTrading.tsx', 'utf8');
const lines = content.split('\n');
lines.forEach((line, i) => {
  if (line.includes('useEffect')) {
    console.log(`Line ${i+1}: ${line}`);
  }
});
