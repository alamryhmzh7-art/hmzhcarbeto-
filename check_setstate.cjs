const fs = require('fs');
const execSync = require('child_process').execSync;
const files = execSync('find src -name "*.tsx"').toString().split('\n').filter(Boolean);
files.forEach(file => {
  const content = fs.readFileSync(file, 'utf8');
  if (content.match(/set[A-Z][a-zA-Z0-9]*\(/)) {
    // Try to find setState called directly in render
    const lines = content.split('\n');
    lines.forEach((line, i) => {
       // match setState( without being in a function or arrow function or JSX prop
       if (line.match(/^\s*set[A-Z][a-zA-Z0-9]*\(/)) {
          // It's a line starting with setState. Check if it's inside useEffect
       }
    });
  }
});
