const fs = require('fs');
const glob = require('glob');
const files = glob.sync('src/**/*.tsx');

files.forEach(file => {
  const content = fs.readFileSync(file, 'utf8');
  const regex = /useEffect\(\s*\(\)\s*=>\s*\{[\s\S]*?\}\s*\)/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    console.log(`Found useEffect without deps in ${file} at index ${match.index}`);
    console.log(match[0].slice(-20));
  }
});
