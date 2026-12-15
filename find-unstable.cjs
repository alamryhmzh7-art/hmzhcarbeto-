const fs = require('fs');
const path = require('path');

function processFile(file) {
  const code = fs.readFileSync(file, 'utf8');
  const lines = code.split('\n');
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Very simple check: lines containing "useEffect" and "setState" nearby
    if (line.includes('useEffect')) {
      const block = lines.slice(i, i + 30).join('\n');
      const depsMatch = block.match(/},\s*\[(.*?)\]\s*\)/);
      if (depsMatch) {
        const depsStr = depsMatch[1];
        const deps = depsStr.split(',').map(s => s.trim()).filter(Boolean);
        
        for (const dep of deps) {
          // If dep is just a word like `activePair`, it might be an object
          // Let's print out all object-like dependencies
          if (!dep.includes('.')) {
            // Might be an object
            // console.log(`${file}:${i+1} might depend on object: ${dep}`);
          }
        }
      }
    }
  }
}

const glob = require('child_process').execSync('find src -name "*.tsx"').toString().split('\n').filter(Boolean);
glob.forEach(processFile);
