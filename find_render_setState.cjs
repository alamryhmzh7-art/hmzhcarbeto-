const fs = require('fs');
const execSync = require('child_process').execSync;
const files = execSync('find src -name "*.tsx"').toString().split('\n').filter(Boolean);
files.forEach(file => {
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split('\n');
  let inJSX = false;
  lines.forEach((line, i) => {
    if (line.match(/return\s*\(/)) inJSX = true;
    if (inJSX && line.match(/^\s*set[A-Z][a-zA-Z0-9]*\(/)) {
      console.log(`${file}:${i+1}: ${line}`);
    }
    // simple heuristic, this might not catch everything but it's a start
  });
});
