import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'docs');
const apiBase = String(process.argv[2] || process.env.SILICON_API_BASE || '').trim().replace(/\/+$/, '');
const files = [
  'index.html',
  'app.html',
  'legal.html',
  'app.css',
  'app-refresh.css',
  'app-extras.css',
  'landing-extras.css',
  'legal.css',
  'games.js',
  'app.js',
  'workspace.js',
  'site-tools.js',
  'styles.css'
];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const file of files) fs.copyFileSync(path.join(root, file), path.join(out, file));
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
for (const asset of ['variables.css', 'icon-64.jpg', 'icon-128.jpg']) {
  fs.copyFileSync(path.join(root, 'assets', asset), path.join(out, 'assets', asset));
}
fs.writeFileSync(path.join(out, 'config.js'), "window.SILICON_API_BASE = " + JSON.stringify(apiBase) + ";\n");
console.log('Built GitHub Pages files in docs/. API base: ' + (apiBase || 'same origin'));
