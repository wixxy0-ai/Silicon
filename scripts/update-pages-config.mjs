import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokenFile = path.join(root, 'data', 'github-token.txt');
const token = String(process.env.GITHUB_TOKEN || '').trim()
  || (fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8').trim() : '');
const url = String(process.argv[2] || '').trim().replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9.-]+$/i.test(url)) {
  console.error('Pass a valid https tunnel URL.');
  process.exit(1);
}
if (!token) {
  console.warn('No GitHub token saved. Skipped updating the hosted site address.');
  process.exit(0);
}
const repo = process.env.SILICON_GITHUB_REPO || 'wixxy0-ai/Silicon';
const api = 'https://api.github.com/repos/' + repo + '/contents/docs/config.js';
const headers = {
  Authorization: 'Bearer ' + token,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'silicon-local'
};
try {
  const current = await fetch(api, { headers });
  let sha = '';
  if (current.ok) {
    const info = await current.json();
    sha = info.sha || '';
  } else if (current.status !== 404) {
    const text = await current.text();
    throw new Error('GitHub read failed: HTTP ' + current.status + ' ' + text.slice(0, 160));
  }
  const content = 'window.SILICON_API_BASE = ' + JSON.stringify(url) + ';\n';
  const body = {
    message: 'Update laptop backend address',
    content: Buffer.from(content, 'utf8').toString('base64'),
    branch: 'main'
  };
  if (sha) body.sha = sha;
  const saved = await fetch(api, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!saved.ok) {
    const text = await saved.text();
    throw new Error('GitHub update failed: HTTP ' + saved.status + ' ' + text.slice(0, 160));
  }
  console.log('Hosted site now points to: ' + url);
} catch (error) {
  console.warn('Could not update the hosted site address. ' + (error.message || ''));
}
