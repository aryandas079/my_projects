import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';

const base = process.env.PAGES_BASE || '/';
const read = file => readFileSync('dist/' + file, 'utf8');

function verify(url) {
  assert(url.startsWith(base), 'Outside Pages base: ' + url);
  const path = url.slice(base.length).split(/[?#]/)[0];
  if (path) assert(statSync('dist/' + path).isFile(), 'Missing file: ' + url);
}

for (const file of ['index.html', 'project/index.html']) {
  const html = read(file);
  assert(html.includes(base + '_astro/'), 'Missing bundles in ' + file);
  for (const [,url] of html.matchAll(/(?:href|src)="(\/[^"]+)"/g)) {
    verify(url);
    if (url.endsWith('.css')) {
      const css = read(url.slice(base.length));
      for (const [,asset] of css.matchAll(/url\(["']?(\/[^"')]+)/g)) verify(asset);
    }
  }
}
assert(read('project/index.html').includes(base + '#projects'));
for (const name of ['repo-meta.json', 'og-map.json']) JSON.parse(read(name));
console.log('Verified both routes, bundled assets and metadata under ' + base);
