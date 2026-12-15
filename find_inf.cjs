const fs = require('fs');
const execSync = require('child_process').execSync;
const files = execSync('find src -name "*.tsx"').toString().split('\n').filter(Boolean);
files.forEach(file => {
  const content = fs.readFileSync(file, 'utf8');
  // Match useEffect that does not end with `}, [anything]);` or `}, []);`
  // A simple way is to match all useEffects, and check their last line before the closing parenthesis.
  
  let i = 0;
  while ((i = content.indexOf('useEffect(', i)) !== -1) {
    let openCount = 0;
    let endIndex = -1;
    for (let j = i + 10; j < content.length; j++) {
      if (content[j] === '(') openCount++;
      else if (content[j] === ')') {
        if (openCount === 0) {
          endIndex = j;
          break;
        }
        openCount--;
      }
    }
    if (endIndex !== -1) {
      const effectBody = content.substring(i, endIndex + 1);
      if (!effectBody.match(/\},\s*\[.*\]\s*\)$/) && !effectBody.match(/\},\s*[a-zA-Z0-9_]+\s*\)$/)) {
        console.log(`Found missing deps in ${file} around index ${i}`);
        console.log(effectBody.slice(0, 100) + '...' + effectBody.slice(-50));
      }
    }
    i = endIndex !== -1 ? endIndex : i + 10;
  }
});
