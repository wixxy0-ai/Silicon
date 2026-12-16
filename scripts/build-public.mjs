import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public');
const files = [
  'index.html',
  'app.html',
  'legal.html',
  'app.css',
  'app-refresh.css',
  'legal.css',
  'app.js',
  'workspace.js',
  'site-tools.js',
  'styles.css',
  'config.js'
];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const file of files) fs.copyFileSync(path.join(root, file), path.join(out, file));
fs.cpSync(path.join(root, 'assets'), path.join(out, 'assets'), { recursive: true });
console.log('Copied site files to public/.');
