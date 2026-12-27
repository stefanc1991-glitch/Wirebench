// Bundles everything into one self-contained page: dist/wirebench.html
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const { outputFiles } = await build({ entryPoints: ['src/ui/main.js'], bundle: true, format: 'esm', target: 'es2022', write: false, charset: 'utf8' });
const js = outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const page = readFileSync('src/ui/index.html', 'utf8').replace('/*STYLE*/', () => readFileSync('src/ui/style.css', 'utf8')).replace('/*SCRIPT*/', () => js);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/wirebench.html', page);
console.log(`dist/wirebench.html  ${(page.length / 1024).toFixed(0)} KB`);
