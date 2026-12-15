const fs = require('fs');
const execSync = require('child_process').execSync;
const files = execSync('find src -name "*.tsx"').toString().split('\n').filter(Boolean);

files.forEach(file => {
  const content = fs.readFileSync(file, 'utf8');
  // Match useEffect(() => { ... }) without second argument
  const regex = /useEffect\(\s*\(\)\s*=>\s*\{[\s\S]*?\}\s*\)/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    console.log(`Found useEffect without deps in ${file} at index ${match.index}`);
  }
});
