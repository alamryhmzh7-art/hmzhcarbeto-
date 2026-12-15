const fs = require('fs');
const content = fs.readFileSync('src/components/BotTrading.tsx', 'utf8');
const lines = content.split('\n');
lines.forEach((line, i) => {
  if (line.match(/^\s*set[A-Z][a-zA-Z0-9]*\(/)) {
    // Check previous 5 lines for function definition or useEffect
    const start = Math.max(0, i - 15);
    const context = lines.slice(start, i + 1).join('\n');
    if (!context.includes('=>') && !context.includes('function') && !context.includes('onClick') && !context.includes('onChange')) {
      console.log(`Potential render state update at line ${i+1}:`);
      console.log(line);
      console.log('Context:\n', context);
      console.log('---');
    }
  }
});
