const esbuild = require('esbuild');
const fs = require('node:fs');
const { version } = require('./package.json');
const header = fs.readFileSync('src/userscript/header.txt', 'utf8').trim().replace('@VERSION@', version);
const options = {
  entryPoints: ['src/userscript/main.js'], bundle: true, format: 'iife',
  loader: { '.css': 'text' },
  target: 'es2020', charset: 'utf8', banner: { js: header },
  define: { __SCRIPT_VERSION__: JSON.stringify(version) }
};
esbuild.buildSync({ ...options, outfile: 'dist/content.debug.js' });
fs.copyFileSync('dist/content.debug.js', 'content.js');
fs.copyFileSync('dist/content.debug.js', 'dist/content.user.js');
fs.writeFileSync('dist/content.meta.js', header + '\n');
console.log('Built userscript v' + version + ' (readable userscript and update metadata)');
