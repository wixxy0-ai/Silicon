/* Silicon server. Real accounts, sessions, chat, moderation, ranks, and AI moderators.
   No external packages. Data lives in data/silicon.json, or in Upstash Redis when configured for hosting. */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'silicon.json');
const PORT = Number(process.env.PORT) || 4173;
const HOST = String(process.env.HOST || (process.env.RENDER || process.env.RENDER_EXTERNAL_URL ? '0.0.0.0' : '127.0.0.1')).trim() || '127.0.0.1';
const AI_CAP = 125;
const AI_COLORS = ['sage', 'amber', 'oxblood', 'violet', 'slate', 'rose'];
const OWNER_EMAIL = 'wixxy0@gmail.com';
const FAKE_SEED_IDS = new Set(['u_host', 'u_jules', 'u_niko', 'u_sana', 'u_ivo']);
const FAKE_SEED_NAMES = new Set(['Mara', 'Jules', 'Niko', 'Sana', 'Ivo']);
const AI_FILTER_PATTERNS = [
  /\b(?:kys|kill yourself|go die)\b/i,
  /\b(?:idiot|moron|retard(?:ed)?|shut up)\b/i
];
const AI_PROVIDERS = ['OpenAI', 'Anthropic', 'Google Gemini', 'xAI', 'Mistral', 'Custom'];
const RESERVED_NAMES = new Set(['guest', 'system', 'silicon']);
const SESSION_DAYS = 7;
const APP_SECRET = String(process.env.SILICON_SECRET || '').trim();
if (APP_SECRET.length < 32) {
  console.error('[silicon] Set SILICON_SECRET to a random value with at least 32 characters before starting the server.');
  console.error(`[silicon] Example: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`);
  process.exit(1);
}

/* Optional remote storage. On Render, local files vanish when the free service sleeps.
   Set both Upstash values to keep the data. Leave both empty for local file storage. */
const REDIS_URL = String(process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
const REDIS_TOKEN = String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
if (Boolean(REDIS_URL) !== Boolean(REDIS_TOKEN)) {
  console.error('[silicon] Set both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or leave both empty.');
  process.exit(1);
}
const REMOTE_DB = Boolean(REDIS_URL && REDIS_TOKEN);
const REDIS_KEY = String(process.env.SILICON_REDIS_KEY || 'silicon:db:v1').trim() || 'silicon:db:v1';
async function redisCommand(command) {
  let response;
  try {
    response = await fetch(REDIS_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(15000)
    });
  } catch (error) {
    throw new Error('Cannot reach Upstash. ' + (error && error.message ? error.message : ''));
  }
  let payload = null;
  try { payload = await response.json(); } catch { /* no JSON response */ }
  if (!response.ok || (payload && payload.error)) {
    const detail = payload && payload.error ? String(payload.error) : 'HTTP ' + response.status;
    throw new Error('Upstash error: ' + detail);
  }
  return payload ? payload.result : null;
}

/* ---------- Tiny helpers ---------- */
const nowIso = () => new Date().toISOString();
const newId = (prefix) => prefix + '_' + crypto.randomBytes(5).toString('hex');
const clean = (value, max = 200) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
const json = (res, status, data, extraHeaders = {}) => {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(body);
};
const fail = (status, message) => Object.assign(new Error(message), { status });
const fmtTime = (date = new Date()) => {
  try { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date); }
  catch { return '00:00'; }
};
const validEmail = (value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const GEMINI_MODEL = String(process.env.GEMINI_MODEL || '').trim().slice(0, 60) || 'gemini-2.5-flash';
const SUPPORT_TOPICS = ['account help', 'chat', 'games', 'browser', 'safety', 'other'];
const AI_SYSTEM_PROMPT = 'You are Silicon AI, the helpful assistant inside Silicon, a private community app with chat, games, a remote browser, ranks and support tickets. Reply in plain, short English. Use simple sentences and short paragraphs. Do not use markdown tables or long lists unless the user asks. Be direct and practical. Do not claim to perform actions outside this chat. For account problems, tell the member to open a support ticket from the Support page in the app.';
const pickColor = (value) => (AI_COLORS.includes(value) ? value : AI_COLORS[crypto.randomInt(AI_COLORS.length)]);
const colorForUser = (user) => {
  if (user && AI_COLORS.includes(user.avatarColor)) return user.avatarColor;
  const seed = String((user && (user.id || user.username)) || 'silicon');
  return AI_COLORS[parseInt(sha256(seed).slice(0, 8), 16) % AI_COLORS.length];
};

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return salt + ':' + hash;
}
function verifyPassword(password, stored) {
  try {
    const [salt, hash] = String(stored || '').split(':');
    if (!salt || !hash) return false;
    const test = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return expected.length === test.length && crypto.timingSafeEqual(expected, test);
  } catch { return false; }
}
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const maskKey = (key) => {
  const text = String(key);
  if (text.length <= 8) return '••••' + text.slice(-2);
  return text.slice(0, 3) + '••••' + text.slice(-4);
};

/* API keys must be usable by the server for provider calls, so keep them encrypted at rest.
   The encryption secret comes from the SILICON_SECRET environment variable, never from the data file.
   The raw key is never returned to the browser. */
function cipherKeyFor(secret) {
  return crypto.createHash('sha256').update('silicon-api-key-v1:' + secret).digest();
}
function encryptSecretWith(value, secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', cipherKeyFor(secret), iv);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}
function decryptSecretWith(value, secret) {
  try {
    const parts = String(value || '').split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', cipherKeyFor(secret), Buffer.from(parts[1], 'base64url'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
  } catch { return ''; }
}
const encryptSecret = (value) => encryptSecretWith(value, APP_SECRET);
const decryptSecret = (value) => decryptSecretWith(value, APP_SECRET);

/* ---------- Seed data ---------- */
function seedDb() {
  const joined = nowIso();
  const ownerBootstrapPassword = String(process.env.SILICON_OWNER_PASSWORD || '').trim() || crypto.randomBytes(12).toString('base64url');
  const owner = {
    id: 'u_owner', kind: 'human', username: 'alfie', name: 'Alfie', email: OWNER_EMAIL, role: 'owner', rank: 'Founder',
    passwordHash: hashPassword(ownerBootstrapPassword), aiLeft: AI_CAP, joinedAt: joined, sessionVersion: 0,
    timeoutUntil: null, bio: '', avatarColor: pickColor(), showAiTag: false, keyId: null
  };
  if (!process.env.SILICON_OWNER_PASSWORD) {
    console.log('Fresh data created. Owner login: ' + OWNER_EMAIL + '. Owner password: ' + ownerBootstrapPassword);
  }

  const ranks = [
    { id: 'founder', name: 'Founder', desc: 'Reserved for the owner. Full access.', priority: 500, builtin: true, mark: 'F' },
    { id: 'host', name: 'Host', desc: 'For the people who keep the room warm.', priority: 100, builtin: true, mark: 'H' },
    { id: 'moderator', name: 'Moderator', desc: 'Keeps chat calm. AI moderators use this rank by default.', priority: 50, builtin: true, mark: 'M' },
    { id: 'member', name: 'Member', desc: 'A quiet badge. No extra power.', priority: 10, builtin: true, mark: 'M' },
    { id: 'guest', name: 'Guest', desc: 'Reads chat. Needs an account to join.', priority: 0, builtin: true, mark: 'G' }
  ];

  const channels = {
    lobby: { title: 'lobby', sub: 'General talk, links, and quiet hellos.', locked: false, slowSeconds: 0 },
    introductions: { title: 'introductions', sub: 'One hello, so we know who is in the room.', locked: false, slowSeconds: 0 },
    'off-topic': { title: 'off-topic', sub: 'Tea, weather, and other small things.', locked: false, slowSeconds: 0 },
    links: { title: 'links', sub: 'Things worth reading, kept short.', locked: false, slowSeconds: 0 }
  };
  const messages = {};
  Object.keys(channels).forEach((channel) => { messages[channel] = []; });

  return {
    meta: { version: 1, createdAt: joined },
    users: [owner], ranks, channels, messages, reports: [], logs: [], tickets: [],
    keys: [], announcements: [], settings: { aiModeration: true }
  };
}

function normalizeDb(parsed) {
  // Ensure all expected collections exist after upgrades.
  parsed.meta = parsed.meta || { version: 1, createdAt: nowIso() };
  for (const key of ['users', 'ranks', 'reports', 'logs', 'tickets', 'keys', 'announcements']) if (!Array.isArray(parsed[key])) parsed[key] = [];
  if (!parsed.channels) parsed.channels = {};
  if (!parsed.messages) parsed.messages = {};
  if (!parsed.settings) parsed.settings = {};
  if (typeof parsed.settings.aiModeration !== 'boolean') parsed.settings.aiModeration = true;

  // Remove the old placeholder people and their sample content.
  const removedIds = new Set(parsed.users.filter((u) => FAKE_SEED_IDS.has(u.id)).map((u) => u.id));
  if (removedIds.size) {
    parsed.users = parsed.users.filter((u) => !FAKE_SEED_IDS.has(u.id));
    Object.keys(parsed.messages).forEach((channel) => {
      parsed.messages[channel] = (parsed.messages[channel] || []).filter((m) => !removedIds.has(m.authorId) && !(m.authorId == null && FAKE_SEED_NAMES.has(m.name)));
    });
    parsed.tickets = parsed.tickets.filter((t) => !removedIds.has(t.createdById));
    parsed.logs = parsed.logs.filter((l) => !FAKE_SEED_NAMES.has(l.actor));
  }

  // Only the account with the owner email can hold the owner role.
  let owner = parsed.users.find((u) => u.kind !== 'ai' && String(u.email || '').trim().toLowerCase() === OWNER_EMAIL);
  if (!owner) {
    const legacyOwner = parsed.users.find((u) => u.kind !== 'ai' && u.role === 'owner' && !String(u.email || '').trim());
    if (legacyOwner) { legacyOwner.email = OWNER_EMAIL; owner = legacyOwner; }
  }
  parsed.users.forEach((u) => {
    if (u.kind === 'ai') {
      if (!AI_COLORS.includes(u.avatarColor)) u.avatarColor = pickColor(u.avatarColor);
      return;
    }
    if (owner && u.id === owner.id) { u.role = 'owner'; u.rank = 'Founder'; u.email = OWNER_EMAIL; }
    else {
      if (u.role === 'owner') u.role = 'member';
      if (String(u.rank || '').trim().toLowerCase() === 'founder') u.rank = 'Member';
    }
    if (!AI_COLORS.includes(u.avatarColor)) u.avatarColor = colorForUser(u);
  });
  const founder = parsed.ranks.find((r) => r.id === 'founder' || String(r.name || '').toLowerCase() === 'founder');
  if (founder) founder.desc = 'Reserved for the owner. Full access.';
  return parsed;
}
function writeLocalCache(snapshot) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temp = DB_FILE + '.tmp';
  fs.writeFileSync(temp, snapshot);
  fs.renameSync(temp, DB_FILE);
}
async function loadDb() {
  if (!REMOTE_DB) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (REMOTE_DB) {
    let raw;
    try { raw = await redisCommand(['GET', REDIS_KEY]); }
    catch (error) { throw new Error('Could not load data from Upstash: ' + error.message); }
    if (raw) {
      const snapshot = typeof raw === 'string' ? raw : JSON.stringify(raw);
      let parsed;
      try { parsed = normalizeDb(JSON.parse(snapshot)); }
      catch { throw new Error('Data in Upstash is not valid JSON. Fix or clear the key ' + REDIS_KEY + ' before starting.'); }
      try { writeLocalCache(snapshot); } catch { /* local cache only */ }
      return parsed;
    }
    const fresh = seedDb();
    const snapshot = JSON.stringify(fresh, null, 2);
    try { await redisCommand(['SET', REDIS_KEY, snapshot]); }
    catch (error) { throw new Error('Could not save new data to Upstash: ' + error.message); }
    try { writeLocalCache(snapshot); } catch { /* local cache only */ }
    return fresh;
  }
  if (!fs.existsSync(DB_FILE)) {
    const fresh = seedDb();
    writeLocalCache(JSON.stringify(fresh, null, 2));
    return fresh;
  }
  try {
    return normalizeDb(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } catch {
    const backup = DB_FILE + '.broken-' + Date.now();
    try { fs.copyFileSync(DB_FILE, backup); } catch { /* ignore */ }
    const fresh = seedDb();
    writeLocalCache(JSON.stringify(fresh, null, 2));
    return fresh;
  }
}

let db;
try { db = await loadDb(); }
catch (error) {
  console.error('[silicon]', error.message);
  process.exit(1);
}
let saveChain = Promise.resolve();
function saveDb() {
  const snapshot = JSON.stringify(db, null, 2);
  try { writeLocalCache(snapshot); }
  catch (error) {
    if (!REMOTE_DB) throw error;
    console.warn('[silicon] Local cache write failed:', error.message);
  }
  if (!REMOTE_DB) return Promise.resolve();
  // Run saves in order, so an older request cannot overwrite a newer one.
  const run = saveChain.then(() => redisCommand(['SET', REDIS_KEY, snapshot]));
  saveChain = run.catch((error) => { console.error('[silicon] Upstash save failed:', error.message); });
  return run;
}
function migrateLegacySecrets() {
  if (!db.meta || !db.meta.secret) return false;
  const legacySecret = String(db.meta.secret);
  for (const key of db.keys) {
    if (!key.keyEnc) continue;
    const raw = decryptSecretWith(key.keyEnc, legacySecret);
    if (raw) key.keyEnc = encryptSecretWith(raw, APP_SECRET);
    else delete key.keyEnc;
  }
  delete db.meta.secret;
  return true;
}
if (migrateLegacySecrets()) await saveDb();

/* ---------- Sessions ---------- */
function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', APP_SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function verifyToken(token) {
  try {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    const expected = crypto.createHmac('sha256', APP_SECRET).update(body).digest('base64url');
    const a = Buffer.from(sig); const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!data || !data.exp || data.exp < Date.now()) return null;
    return data;
  } catch { return null; }
}
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore */ }
  });
  return out;
}
function sessionCookie(req, value, maxAge) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const secure = proto === 'https' ? '; Secure' : '';
  return `silicon_session=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
function setSession(req, res, payload) {
  const token = signToken({ ...payload, exp: Date.now() + SESSION_DAYS * 86400000 });
  res.setHeader('Set-Cookie', sessionCookie(req, token, SESSION_DAYS * 86400));
  return token;
}
function clearSession(req, res) {
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
}

const guestActor = () => ({ id: 'guest', kind: 'guest', guest: true, username: 'guest', name: 'Guest', email: '', role: 'guest', rank: 'Guest', aiLeft: 0, joinedAt: nowIso(), bio: '', avatarColor: '', showAiTag: false });
function resolveActor(req) {
  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = bearer ? bearer[1].trim() : parseCookies(req).silicon_session;
  const data = verifyToken(token);
  if (!data) return null;
  if (data.guest) return guestActor();
  const user = db.users.find((u) => u.id === data.uid && u.kind === 'human');
  if (!user) return null;
  if (Number(data.sv || 0) !== Number(user.sessionVersion || 0)) return null;
  return user;
}
const isOwner = (actor) => Boolean(actor && !actor.guest && actor.kind !== 'ai' && actor.role === 'owner' && String(actor.email || '').trim().toLowerCase() === OWNER_EMAIL);
const isStaff = (actor) => Boolean(actor && !actor.guest && (isOwner(actor) || actor.role === 'host'));

/* ---------- Client views ---------- */
function meProfile(actor) {
  if (actor.guest) {
    return { id: 'guest', username: 'guest', name: 'Guest', email: '', role: 'guest', rank: 'Guest', guest: true, isAi: false, isOwner: false, aiLeft: 0, joinedAt: actor.joinedAt, bio: '', avatarColor: '', showAiTag: false };
  }
  return {
    id: actor.id, username: actor.username, name: actor.name, email: actor.email || '',
    role: actor.role, rank: actor.rank, guest: false, isAi: false, isOwner: isOwner(actor), aiLeft: isOwner(actor) ? 'unlimited' : actor.aiLeft,
    joinedAt: actor.joinedAt, bio: actor.bio || '', avatarColor: actor.avatarColor || colorForUser(actor), showAiTag: false
  };
}
function publicUser(u) {
  const timedOut = u.timeoutUntil && new Date(u.timeoutUntil).getTime() > Date.now();
  return {
    id: u.id, username: u.username, name: u.name, role: u.kind === 'ai' ? 'moderator' : u.role, rank: u.rank,
    kind: u.kind || 'human', isAi: u.kind === 'ai', showAiTag: Boolean(u.showAiTag), bio: u.bio || '',
    avatarColor: u.avatarColor || '', joinedAt: u.joinedAt, timeoutUntil: timedOut ? u.timeoutUntil : null
  };
}
function staffUser(u) {
  return { ...publicUser(u), email: u.kind === 'ai' ? '' : (u.email || ''), keyId: u.keyId || null, protected: u.role === 'owner' && u.kind !== 'ai' };
}
function messageForClient(message) {
  const author = message.authorId ? db.users.find((u) => u.id === message.authorId) : null;
  const isAi = author ? author.kind === 'ai' : Boolean(message.isAi);
  return {
    id: message.id, channel: message.channel, authorId: message.authorId || null,
    name: author ? author.name : message.name,
    tag: author ? author.rank : message.tag,
    isAi, showAiTag: isAi && Boolean(author ? author.showAiTag : message.showAiTag),
    avatarColor: author ? (author.avatarColor || '') : (message.avatarColor || ''),
    color: message.color || (author ? colorForUser(author) : (message.avatarColor || '')),
    time: message.time, text: message.deleted ? 'Message removed by a moderator.' : message.text,
    deleted: Boolean(message.deleted), createdAt: message.createdAt, notice: Boolean(message.notice)
  };
}
function computeStats() {
  const now = Date.now();
  return {
    members: db.users.filter((u) => u.kind === 'human').length,
    aiModerators: db.users.filter((u) => u.kind === 'ai').length,
    messages: Object.values(db.messages).reduce((sum, list) => sum + list.filter((m) => !m.deleted).length, 0),
    openReports: db.reports.filter((r) => r.status === 'open').length,
    activeKeys: db.keys.filter((k) => k.active).length,
    lockedChannels: Object.values(db.channels).filter((c) => c.locked).length,
    slowChannels: Object.values(db.channels).filter((c) => c.slowSeconds > 0).length,
    timeouts: db.users.filter((u) => u.kind === 'human' && u.timeoutUntil && new Date(u.timeoutUntil).getTime() > now).length
  };
}
function stateFor(actor) {
  const staff = isStaff(actor);
  const channels = {};
  Object.keys(db.channels).forEach((key) => {
    const c = db.channels[key];
    channels[key] = { title: c.title, sub: c.sub, locked: Boolean(c.locked), slowSeconds: Number(c.slowSeconds) || 0 };
  });
  const messages = {};
  Object.keys(db.channels).forEach((key) => {
    messages[key] = (db.messages[key] || []).slice(-200).map(messageForClient);
  });
  const connection = geminiConnection();
  const state = {
    me: meProfile(actor),
    users: db.users.map(staff ? staffUser : publicUser),
    ranks: db.ranks.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0)),
    channels, messages,
    announcements: db.announcements.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 30),
    settings: { aiModeration: db.settings.aiModeration !== false },
    ai: {
      configured: Boolean(connection), provider: 'Google Gemini', model: GEMINI_MODEL,
      source: connection ? connection.source : ''
    }
  };
  if (!actor.guest) {
    state.myTickets = db.tickets
      .filter((ticket) => ticket.createdById === actor.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }
  if (staff) {
    state.reports = db.reports.slice().sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || new Date(b.createdAt) - new Date(a.createdAt));
    state.logs = db.logs.slice(0, 100);
    state.tickets = db.tickets.slice();
    state.keys = db.keys.map((k) => ({
      id: k.id, label: k.label, provider: k.provider, masked: k.masked, last4: k.last4,
      active: Boolean(k.active), createdAt: k.createdAt, createdBy: k.createdBy,
      chatActive: Boolean(connection && connection.source === 'saved' && connection.id === k.id),
      accountCount: db.users.filter((u) => u.kind === 'ai' && u.keyId === k.id).length
    }));
    state.stats = computeStats();
  }
  return state;
}

function addLog(actorName, text, tag = 'System') {
  db.logs.unshift({ id: newId('log'), at: nowIso(), time: fmtTime(), actor: actorName, text, tag });
  if (db.logs.length > 200) db.logs.length = 200;
}

/* ---------- Domain helpers ---------- */
function geminiConnection() {
  for (const key of db.keys) {
    if (!key.active || key.provider !== 'Google Gemini' || !key.keyEnc) continue;
    const secret = decryptSecret(key.keyEnc);
    if (secret) return { secret, source: 'saved', id: key.id, label: key.label };
  }
  const envKey = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (envKey) return { secret: envKey, source: 'env', id: null, label: 'GEMINI_API_KEY' };
  return null;
}
const findClientUser = (id) => db.users.find((u) => u.id === id);
const findRank = (name) => db.ranks.find((r) => r.name.toLowerCase() === String(name || '').trim().toLowerCase());
const findChannelKey = (key) => Object.prototype.hasOwnProperty.call(db.channels, key) ? key : null;
const findMessage = (id) => {
  for (const channel of Object.keys(db.messages)) {
    const index = (db.messages[channel] || []).findIndex((m) => m.id === id);
    if (index >= 0) return { channel, index, message: db.messages[channel][index] };
  }
  return null;
};
function ensureUniqueUsername(candidate, ignoreId = null) {
  const base = String(candidate || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').replace(/^[._-]+|[._-]+$/g, '').slice(0, 24);
  if (base.length < 2) return null;
  let name = base;
  let n = 2;
  while (db.users.some((u) => u.id !== ignoreId && u.username.toLowerCase() === name)) {
    const suffix = '-' + n++;
    name = base.slice(0, 24 - suffix.length) + suffix;
  }
  return name;
}
function validateUsername(raw, ignoreId = null) {
  const username = clean(raw, 24).toLowerCase();
  if (username.length < 2 || username.length > 24) throw fail(400, 'Use 2 to 24 characters for the username.');
  if (!/^[a-z0-9._-]+$/.test(username)) throw fail(400, 'Use letters, numbers, dots, dashes, or underscores in the username.');
  if (RESERVED_NAMES.has(username)) throw fail(400, 'That username is reserved.');
  if (db.users.some((u) => u.id !== ignoreId && u.username.toLowerCase() === username)) throw fail(409, 'That username is already taken.');
  return username;
}

/* ---------- Request body ---------- */
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 200000) throw fail(413, 'Request is too large.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { throw fail(400, 'Invalid JSON body.'); }
}

/* ---------- API ---------- */
async function handleApi(req, res, url) {
  const method = req.method || 'GET';
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const route = parts.slice(1).join('/');

  // API CORS. Cross-origin clients use a bearer token; no cross-site cookies are needed.
  if (url.pathname.startsWith('/api/')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, ngrok-skip-browser-warning');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  }

  /* ----- Auth ----- */
  if (route === 'auth/signup' && method === 'POST') {
    const body = await readJson(req);
    const username = validateUsername(body.username);
    const password = String(body.password || '');
    const email = clean(body.email, 80).toLowerCase();
    if (password.length < 6) throw fail(400, 'Use at least 6 characters for the password.');
    if (!validEmail(email)) throw fail(400, 'Enter a valid email, or leave it empty.');
    if (email === OWNER_EMAIL) throw fail(403, 'That email is reserved for the owner account.');
    if (email && db.users.some((u) => u.kind === 'human' && String(u.email || '').trim().toLowerCase() === email)) throw fail(409, 'That email is already in use.');
    if (body.ageConfirm !== true) throw fail(400, 'Confirm that you are 13 or older.');
    if (body.acceptTerms !== true) throw fail(400, 'Agree to the Terms and Privacy Policy to create an account.');
    const user = {
      id: newId('u'), kind: 'human', username, name: username.charAt(0).toUpperCase() + username.slice(1), email,
      role: 'member', rank: 'Member', passwordHash: hashPassword(password), aiLeft: AI_CAP,
      joinedAt: nowIso(), termsAcceptedAt: nowIso(), sessionVersion: 0, timeoutUntil: null, bio: '', avatarColor: pickColor(), showAiTag: false, keyId: null
    };
    db.users.push(user);
    addLog(user.name, 'Created an account.', 'Account');
    await saveDb();
    const token = setSession(req, res, { uid: user.id, sv: user.sessionVersion });
    return json(res, 201, { profile: meProfile(user), state: stateFor(user), token });
  }

  if (route === 'auth/login' && method === 'POST') {
    const body = await readJson(req);
    const login = clean(body.username, 80).toLowerCase();
    const password = String(body.password || '');
    const match = db.users.find((u) => u.kind === 'human' && (u.username.toLowerCase() === login || (u.email && String(u.email).trim().toLowerCase() === login)));
    if (!match && login.includes('@')) {
      const aiMatch = db.users.find((u) => u.kind === 'ai' && u.username.toLowerCase() === login);
      if (aiMatch) throw fail(403, 'AI accounts cannot sign in. Only their API key can act as them.');
    }
    const user = match || null;
    if (!user || !verifyPassword(password, user.passwordHash)) throw fail(401, 'That login and password do not match.');
    const token = setSession(req, res, { uid: user.id, sv: Number(user.sessionVersion || 0) });
    return json(res, 200, { profile: meProfile(user), state: stateFor(user), token });
  }

  if (route === 'auth/guest' && method === 'POST') {
    const token = setSession(req, res, { guest: true });
    const guest = guestActor();
    return json(res, 200, { profile: meProfile(guest), state: stateFor(guest), token });
  }

  if (route === 'auth/logout' && method === 'POST') {
    clearSession(req, res);
    return json(res, 200, { ok: true });
  }

  const actor = resolveActor(req);
  if (!actor && !route.startsWith('ai/')) return json(res, 401, { error: 'Please sign in.' });

  if (route === 'me' && method === 'GET') {
    return json(res, 200, { profile: meProfile(actor), state: stateFor(actor) });
  }

  if (route === 'state' && method === 'GET') {
    return json(res, 200, stateFor(actor));
  }

  if (route === 'me' && method === 'PATCH') {
    if (actor.guest) throw fail(403, 'Guests cannot save a profile.');
    const body = await readJson(req);
    const name = clean(body.name, 24);
    const email = clean(body.email, 80).toLowerCase();
    if (name.length < 2) throw fail(400, 'Use at least 2 characters for the display name.');
    if (!validEmail(email)) throw fail(400, 'Enter a valid email, or leave it empty.');
    if (isOwner(actor) && email !== OWNER_EMAIL) throw fail(403, 'The owner email is locked to ' + OWNER_EMAIL + '.');
    if (!isOwner(actor) && email === OWNER_EMAIL) throw fail(403, 'That email is reserved for the owner account.');
    if (email && db.users.some((u) => u.id !== actor.id && u.kind === 'human' && String(u.email || '').trim().toLowerCase() === email)) throw fail(409, 'That email is already in use.');
    actor.name = name;
    actor.email = email;
    if (body.bio !== undefined) actor.bio = clean(body.bio, 160);
    if (body.avatarColor !== undefined && (AI_COLORS.includes(body.avatarColor) || body.avatarColor === '')) actor.avatarColor = body.avatarColor || colorForUser(actor);
    await saveDb();
    return json(res, 200, { profile: meProfile(actor), state: stateFor(actor) });
  }

  if (route === 'me/password' && method === 'POST') {
    if (actor.guest) throw fail(403, 'Guests cannot change a password.');
    const body = await readJson(req);
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    if (!verifyPassword(currentPassword, actor.passwordHash)) throw fail(403, 'Current password is not correct.');
    if (newPassword.length < 8) throw fail(400, 'Use at least 8 characters for the new password.');
    if (newPassword.length > 128) throw fail(400, 'That password is too long.');
    if (newPassword === currentPassword) throw fail(400, 'Choose a new password that is different from the current one.');
    actor.passwordHash = hashPassword(newPassword);
    actor.sessionVersion = Number(actor.sessionVersion || 0) + 1;
    addLog(actor.name, 'Changed account password.', 'Account');
    await saveDb();
    const token = setSession(req, res, { uid: actor.id, sv: actor.sessionVersion });
    return json(res, 200, { ok: true, message: 'Password changed. Other sessions were signed out.', token });
  }

  if (route === 'me' && method === 'DELETE') {
    if (actor.guest) throw fail(403, 'Guests do not have an account to delete.');
    if (isOwner(actor)) throw fail(403, 'The owner account cannot be deleted here. Use Support to request data removal.');
    const userId = actor.id;
    db.users = db.users.filter((u) => u.id !== userId);
    Object.keys(db.messages).forEach((channel) => {
      db.messages[channel] = (db.messages[channel] || []).filter((m) => m.authorId !== userId);
    });
    db.reports = db.reports.filter((r) => r.reporterId !== userId);
    db.tickets = db.tickets.filter((t) => t.createdById !== userId);
    addLog('System', 'A member deleted their account and personal data.', 'Account');
    await saveDb();
    clearSession(req, res);
    return json(res, 200, { ok: true, message: 'Account deleted.' });
  }

  if (route === 'me/ai-use' && method === 'POST') {
    if (actor.guest) throw fail(403, 'Guests cannot use Silicon AI messages.');
    if (!isOwner(actor)) actor.aiLeft = Math.max(0, Number(actor.aiLeft || 0) - 1);
    await saveDb();
    return json(res, 200, { profile: meProfile(actor) });
  }

  if (route === 'me/export' && method === 'GET') {
    if (actor.guest) return json(res, 200, { app: 'Silicon', exportedAt: nowIso(), profile: meProfile(actor) });
    const authored = [];
    Object.keys(db.messages).forEach((channel) => {
      (db.messages[channel] || []).forEach((m) => {
        if (m.authorId === actor.id && !m.deleted) authored.push({ channel, time: m.time, text: m.text, createdAt: m.createdAt });
      });
    });
    return json(res, 200, {
      app: 'Silicon', exportedAt: nowIso(), profile: meProfile(actor),
      messages: authored,
      ai: { messagesLeft: isOwner(actor) ? 'unlimited' : actor.aiLeft, cap: AI_CAP }
    });
  }

  /* ----- Chat ----- */
  if (route === 'chat/messages' && method === 'POST') {
    if (actor.guest) throw fail(403, 'Guests can read chat, but need an account to send.');
    const body = await readJson(req);
    const channelKey = findChannelKey(body.channel);
    if (!channelKey) throw fail(404, 'That channel does not exist.');
    const channel = db.channels[channelKey];
    const text = clean(body.text, 400);
    if (!text) throw fail(400, 'Write a message first.');
    const now = Date.now();
    if (!isOwner(actor) && actor.timeoutUntil && new Date(actor.timeoutUntil).getTime() > now) {
      const until = new Date(actor.timeoutUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
      throw fail(403, 'You are timed out until ' + until + '.');
    }
    if (!isOwner(actor) && db.settings.aiModeration !== false && AI_FILTER_PATTERNS.some((pattern) => pattern.test(text))) {
      throw fail(422, 'AI moderation held that message. Keep it respectful.');
    }
    if (channel.locked && !isStaff(actor)) throw fail(403, 'This channel is locked.');
    if (channel.slowSeconds > 0 && !isStaff(actor)) {
      const last = (db.messages[channelKey] || []).slice().reverse().find((m) => m.authorId === actor.id);
      if (last) {
        const elapsed = (now - new Date(last.createdAt).getTime()) / 1000;
        if (elapsed < channel.slowSeconds) throw fail(429, 'Slow mode is on. Wait ' + Math.ceil(channel.slowSeconds - elapsed) + 's before sending again.');
      }
    }
    const message = {
      id: newId('m'), channel: channelKey, authorId: actor.id, name: actor.name, tag: actor.rank,
      time: fmtTime(), text, createdAt: nowIso(), deleted: false, isAi: false, showAiTag: false, avatarColor: colorForUser(actor), color: colorForUser(actor)
    };
    db.messages[channelKey].push(message);
    await saveDb();
    return json(res, 201, { message: messageForClient(message) });
  }

  if (route === 'chat/report' && method === 'POST') {
    if (actor.guest) throw fail(403, 'Guests cannot send reports.');
    const body = await readJson(req);
    const found = findMessage(String(body.messageId || ''));
    if (!found) throw fail(404, 'That message no longer exists.');
    if (found.message.authorId === actor.id) throw fail(400, 'You cannot report your own message.');
    if (found.message.deleted) throw fail(400, 'That message is already removed.');
    if (db.reports.some((r) => r.messageId === found.message.id && r.reporterId === actor.id && r.status === 'open')) throw fail(409, 'You already reported this message.');
    const reason = clean(body.reason, 160) || 'Reported from chat.';
    const report = {
      id: newId('r'), messageId: found.message.id, channel: found.channel, reporterId: actor.id, reporterName: actor.name,
      reason, status: 'open', createdAt: nowIso(), resolvedBy: null, resolution: ''
    };
    db.reports.push(report);
    addLog(actor.name, 'Reported a message in #' + found.channel + '.', 'Report');
    await saveDb();
    return json(res, 201, { ok: true, reportId: report.id });
  }

  /* ----- Support tickets ----- */
  if (route === 'support/tickets' && method === 'POST') {
    if (actor.guest) throw fail(403, 'Guests cannot open support tickets. Create an account first.');
    const body = await readJson(req);
    const subject = clean(body.subject, 120);
    const rawTopic = String(body.topic || '').trim().toLowerCase();
    const topic = SUPPORT_TOPICS.includes(rawTopic) ? rawTopic : 'other';
    const message = String(body.message == null ? '' : body.message).replace(/\r\n?/g, '\n').trim().slice(0, 2000);
    if (subject.length < 3) throw fail(400, 'Use at least 3 characters for the subject.');
    if (message.length < 10) throw fail(400, 'Write at least 10 characters about the problem.');
    const openForUser = db.tickets.filter((ticket) => ticket.createdById === actor.id && ticket.status !== 'resolved').length;
    if (openForUser >= 5) throw fail(429, 'You already have 5 open tickets. Wait for one to be resolved first.');
    const ticket = {
      id: newId('t'), subject, fromName: actor.name, fromUsername: actor.username, createdById: actor.id,
      topic, status: 'open', body: message, createdAt: nowIso()
    };
    db.tickets.push(ticket);
    addLog(actor.name, 'Opened support ticket: ' + subject + '.', 'Support');
    await saveDb();
    return json(res, 201, { ticket, message: 'Support ticket opened. We can see it now.', state: stateFor(actor) });
  }

  /* ----- Silicon AI chat (signed-in members) ----- */
  if (route === 'ai/chat' && method === 'POST') {
    if (!actor) throw fail(401, 'Please sign in.');
    if (actor.guest) throw fail(403, 'Guests cannot use Silicon AI chat. Create an account first.');
    if (!isOwner(actor) && Number(actor.aiLeft || 0) <= 0) throw fail(429, 'You have used all 125 AI messages this cycle.');
    const body = await readJson(req);
    const history = Array.isArray(body.messages) ? body.messages.slice(-16) : [];
    const contents = [];
    for (const item of history) {
      const text = String(item && item.text != null ? item.text : '').trim().slice(0, 4000);
      if (!text) continue;
      const role = item && (item.role === 'ai' || item.role === 'model' || item.role === 'assistant') ? 'model' : 'user';
      if (contents.length && contents[contents.length - 1].role === role) contents[contents.length - 1].parts.push({ text });
      else contents.push({ role, parts: [{ text }] });
    }
    while (contents.length && contents[0].role !== 'user') contents.shift();
    if (!contents.length || contents[contents.length - 1].role !== 'user') throw fail(400, 'Write a message first.');

    const connection = geminiConnection();
    if (!connection) {
      throw fail(503, isStaff(actor)
        ? 'No Google Gemini key is saved. Add one in Manage → AI accounts.'
        : 'Silicon AI is not connected yet.');
    }
    const requestBody = {
      systemInstruction: { parts: [{ text: isOwner(actor) ? AI_SYSTEM_PROMPT + ' The current user is the owner of Silicon. They have full access and no message limits.' : AI_SYSTEM_PROMPT }] },
      contents,
      generationConfig: { temperature: 0.7, maxOutputTokens: 1024 }
    };
    if (isOwner(actor)) {
      requestBody.safetySettings = ['HARM_CATEGORY_HARASSMENT', 'HARM_CATEGORY_HATE_SPEECH', 'HARM_CATEGORY_SEXUALLY_EXPLICIT', 'HARM_CATEGORY_DANGEROUS_CONTENT', 'HARM_CATEGORY_CIVIC_INTEGRITY'].map((category) => ({ category, threshold: 'BLOCK_NONE' }));
    }
    let response;
    try {
      response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(GEMINI_MODEL) + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': connection.secret },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(30000)
      });
    } catch (error) {
      if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw fail(504, 'Google Gemini took too long to reply. Try again.');
      throw fail(502, 'Cannot reach Google Gemini right now. Try again.');
    }
    let data = null;
    try { data = await response.json(); } catch { /* provider returned no JSON */ }
    if (!response.ok) {
      const detail = data && data.error && data.error.message ? String(data.error.message) : '';
      console.warn('[silicon] Gemini error', response.status, detail.slice(0, 300));
      if (response.status === 429) throw fail(429, 'Google Gemini rate limit reached. Try again in a moment.');
      if (response.status === 400 || response.status === 401 || response.status === 403) throw fail(502, 'Google Gemini rejected the saved API key. Check the key in Manage → AI accounts.');
      throw fail(502, 'Google Gemini could not answer right now. Try again.');
    }
    const candidate = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
    const parts = candidate && candidate.content && Array.isArray(candidate.content.parts) ? candidate.content.parts : [];
    const reply = parts.filter((part) => part && typeof part.text === 'string' && !part.thought).map((part) => part.text).join('').trim();
    if (!reply) {
      const block = data && data.promptFeedback && data.promptFeedback.blockReason;
      console.warn('[silicon] Gemini empty reply', block || 'no text');
      throw fail(502, block ? 'Google Gemini blocked that request. Try a different question.' : 'Google Gemini returned an empty reply. Try again.');
    }
    if (!isOwner(actor)) actor.aiLeft = Math.max(0, Number(actor.aiLeft || 0) - 1);
    await saveDb();
    return json(res, 200, { reply, profile: meProfile(actor) });
  }

  /* ----- Staff tools ----- */
  if (url.pathname.startsWith('/api/admin/')) {
    if (!isStaff(actor)) throw fail(403, 'Admin tools need an admin account.');
  }

  if (route === 'admin/refresh' && method === 'POST') {
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route.startsWith('admin/channels/') && method === 'PATCH') {
    const channelKey = findChannelKey(decodeURIComponent(route.slice('admin/channels/'.length)));
    if (!channelKey) throw fail(404, 'That channel does not exist.');
    const body = await readJson(req);
    const channel = db.channels[channelKey];
    const notes = [];
    if (body.locked !== undefined) {
      channel.locked = Boolean(body.locked);
      notes.push((channel.locked ? 'Locked' : 'Unlocked') + ' #' + channel.title + '.');
    }
    if (body.slowSeconds !== undefined) {
      const seconds = Math.max(0, Math.min(3600, Math.floor(Number(body.slowSeconds) || 0)));
      channel.slowSeconds = seconds;
      notes.push('Set slow mode in #' + channel.title + ' to ' + (seconds ? seconds + 's' : 'off') + '.');
    }
    notes.forEach((text) => addLog(actor.name, text, 'Channel'));
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route === 'admin/settings' && method === 'PATCH') {
    if (!isOwner(actor)) throw fail(403, 'Only the owner can change AI settings.');
    const body = await readJson(req);
    if (body.aiModeration !== undefined) {
      db.settings.aiModeration = Boolean(body.aiModeration);
      addLog(actor.name, 'Turned AI moderation ' + (db.settings.aiModeration ? 'on' : 'off') + '.', 'AI');
      await saveDb();
    }
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route === 'admin/announce' && method === 'POST') {
    const body = await readJson(req);
    const channelKey = findChannelKey(body.channel || 'lobby') || 'lobby';
    const text = clean(body.text, 300);
    if (text.length < 2) throw fail(400, 'Write an announcement first.');
    const color = pickColor(body.color);
    const announcement = {
      id: newId('a'), text, color, channel: channelKey, authorId: actor.id,
      authorName: actor.name, createdAt: nowIso()
    };
    db.announcements.unshift(announcement);
    if (db.announcements.length > 50) db.announcements.length = 50;
    db.messages[channelKey].push({
      id: newId('m'), channel: channelKey, authorId: actor.id, name: actor.name, tag: 'Announcement',
      time: fmtTime(), text, createdAt: nowIso(), deleted: false, isAi: false, showAiTag: false, avatarColor: color, color, notice: true
    });
    addLog(actor.name, 'Posted an announcement in #' + channelKey + '.', 'Notice');
    await saveDb();
    return json(res, 201, { state: stateFor(actor), announcement });
  }

  if (route.startsWith('admin/messages/') && method === 'DELETE') {
    const id = decodeURIComponent(route.slice('admin/messages/'.length));
    const found = findMessage(id);
    if (!found) throw fail(404, 'That message no longer exists.');
    if (found.message.deleted) throw fail(400, 'That message is already removed.');
    const author = found.message.authorId ? findClientUser(found.message.authorId) : null;
    if (author && isOwner(author) && !isOwner(actor)) throw fail(403, 'Only the owner can remove their own messages.');
    found.message.deleted = true;
    found.message.deletedBy = actor.name;
    found.message.deletedAt = nowIso();
    db.reports.forEach((r) => {
      if (r.messageId === id && r.status === 'open') { r.status = 'resolved'; r.resolvedBy = actor.name; r.resolution = 'Message removed'; }
    });
    addLog(actor.name, 'Removed a message by ' + (found.message.name || 'a member') + ' in #' + found.channel + '.', 'Mod');
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route.startsWith('admin/reports/') && method === 'PATCH') {
    const id = decodeURIComponent(route.slice('admin/reports/'.length));
    const report = db.reports.find((r) => r.id === id);
    if (!report) throw fail(404, 'That report does not exist.');
    const body = await readJson(req);
    const status = body.status === 'dismissed' ? 'dismissed' : 'resolved';
    report.status = status;
    report.resolvedBy = actor.name;
    report.resolution = status === 'dismissed' ? 'Dismissed' : 'Resolved';
    addLog(actor.name, (status === 'dismissed' ? 'Dismissed' : 'Resolved') + ' a report from ' + report.reporterName + ' in #' + report.channel + '.', 'Report');
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route.startsWith('admin/users/') && method === 'PATCH') {
    const tail = route.slice('admin/users/'.length);
    const [rawId, action] = tail.split('/');
    const userId = decodeURIComponent(rawId || '');
    const target = findClientUser(userId);
    if (!target) throw fail(404, 'That account does not exist.');
    if (target.kind === 'ai') throw fail(400, 'Edit AI moderators in the AI accounts tab.');
    if (isOwner(target) || target.role === 'owner') throw fail(403, 'The owner account is protected.');
    if (actor.role === 'host' && target.role === 'host') throw fail(403, 'A host cannot change another host.');
    const body = await readJson(req);
    if (action === 'rank') {
      const rank = findRank(body.rank);
      if (!rank) throw fail(400, 'Choose a valid rank.');
      if (String(rank.name).toLowerCase() === 'founder') throw fail(403, 'Only ' + OWNER_EMAIL + ' can hold the Founder rank.');
      target.rank = rank.name;
      addLog(actor.name, 'Set ' + target.name + '’s rank to ' + rank.name + '.', 'Rank');
      await saveDb();
      return json(res, 200, { state: stateFor(actor) });
    }
    if (action === 'timeout') {
      const minutes = Math.max(0, Math.min(43200, Math.floor(Number(body.minutes) || 0)));
      if (minutes === 0) {
        target.timeoutUntil = null;
        addLog(actor.name, 'Removed the timeout for ' + target.name + '.', 'Mod');
      } else {
        target.timeoutUntil = new Date(Date.now() + minutes * 60000).toISOString();
        const label = minutes >= 1440 ? (Math.round(minutes / 144) / 10) + ' days' : minutes >= 60 ? Math.round(minutes / 60) + ' hour(s)' : minutes + ' minutes';
        addLog(actor.name, 'Timed out ' + target.name + ' for ' + label + '.', 'Mod');
      }
      await saveDb();
      return json(res, 200, { state: stateFor(actor) });
    }
    throw fail(404, 'Unknown member action.');
  }

  if (route.startsWith('admin/users/') && method === 'DELETE') {
    const id = decodeURIComponent(route.slice('admin/users/'.length));
    const index = db.users.findIndex((u) => u.id === id && u.kind === 'human');
    if (index < 0) throw fail(404, 'That account does not exist.');
    const target = db.users[index];
    if (isOwner(target) || target.role === 'owner') throw fail(403, 'The owner account is protected.');
    if (actor.role === 'host' && target.role === 'host') throw fail(403, 'A host cannot remove another host.');
    db.users.splice(index, 1);
    addLog(actor.name, 'Removed member ' + target.name + ' (@' + target.username + ').', 'Mod');
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route === 'admin/ranks' && method === 'POST') {
    const body = await readJson(req);
    const name = clean(body.name, 24);
    const desc = clean(body.desc, 140) || 'Custom rank.';
    if (name.length < 2) throw fail(400, 'Use at least 2 characters for the rank name.');
    if (db.ranks.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw fail(409, 'A rank with that name already exists.');
    const priority = Math.max(-1000, Math.min(1000, Math.floor(Number(body.priority) || 10)));
    const rank = { id: newId('rk'), name, desc, priority, builtin: false, mark: initialsOf(name) };
    db.ranks.push(rank);
    addLog(actor.name, 'Created custom rank ' + name + '.', 'Rank');
    await saveDb();
    return json(res, 201, { state: stateFor(actor) });
  }

  if (route.startsWith('admin/ranks/') && method === 'PATCH') {
    const id = decodeURIComponent(route.slice('admin/ranks/'.length));
    const rank = db.ranks.find((r) => r.id === id);
    if (!rank) throw fail(404, 'That rank does not exist.');
    if (rank.builtin) throw fail(403, 'Built-in ranks cannot be edited.');
    const body = await readJson(req);
    const previous = rank.name;
    const name = body.name !== undefined ? clean(body.name, 24) : rank.name;
    if (name.length < 2) throw fail(400, 'Use at least 2 characters for the rank name.');
    if (db.ranks.some((r) => r.id !== rank.id && r.name.toLowerCase() === name.toLowerCase())) throw fail(409, 'A rank with that name already exists.');
    rank.name = name;
    if (body.desc !== undefined) rank.desc = clean(body.desc, 140) || rank.desc;
    if (body.priority !== undefined) rank.priority = Math.max(-1000, Math.min(1000, Math.floor(Number(body.priority) || 0)));
    rank.mark = initialsOf(rank.name);
    if (previous !== rank.name) db.users.forEach((u) => { if (u.rank === previous) u.rank = rank.name; });
    addLog(actor.name, 'Edited custom rank ' + rank.name + '.', 'Rank');
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route.startsWith('admin/ranks/') && method === 'DELETE') {
    const id = decodeURIComponent(route.slice('admin/ranks/'.length));
    const index = db.ranks.findIndex((r) => r.id === id);
    if (index < 0) throw fail(404, 'That rank does not exist.');
    const rank = db.ranks[index];
    if (rank.builtin) throw fail(403, 'Built-in ranks cannot be deleted.');
    let moved = 0;
    db.users.forEach((u) => { if (u.rank === rank.name) { u.rank = 'Member'; moved += 1; } });
    db.ranks.splice(index, 1);
    addLog(actor.name, 'Deleted custom rank ' + rank.name + (moved ? '. Moved ' + moved + ' account(s) to Member.' : '.'), 'Rank');
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route === 'admin/keys' && method === 'POST') {
    const body = await readJson(req);
    const label = clean(body.label, 40);
    const provider = AI_PROVIDERS.includes(body.provider) ? body.provider : 'Custom';
    const secret = String(body.key || '').trim();
    if (label.length < 2) throw fail(400, 'Use at least 2 characters for the key label.');
    if (secret.length < 8) throw fail(400, 'Enter an API key with at least 8 characters.');
    if (secret.length > 300) throw fail(400, 'That API key is too long.');
    const duplicate = db.keys.some((k) => k.keyHash === sha256(secret));
    if (duplicate) throw fail(409, 'That API key is already added.');
    const key = {
      id: newId('key'), label, provider, keyHash: sha256(secret), keyEnc: encryptSecret(secret), last4: secret.slice(-4), masked: maskKey(secret),
      active: true, createdAt: nowIso(), createdBy: actor.name
    };
    db.keys.push(key);
    addLog(actor.name, 'Added API key “' + label + '” (' + provider + ').', 'Key');
    await saveDb();
    return json(res, 201, {
      state: stateFor(actor),
      message: provider === 'Google Gemini'
        ? 'API key saved. Silicon AI chat will use it. The same key also works as a Bearer token.'
        : 'API key saved. Use the same key as the Bearer token for the Silicon AI API. Silicon AI chat uses Google Gemini keys.'
    });
  }

  if (route.startsWith('admin/keys/') && method === 'DELETE') {
    const id = decodeURIComponent(route.slice('admin/keys/'.length));
    const index = db.keys.findIndex((k) => k.id === id);
    if (index < 0) throw fail(404, 'That API key does not exist.');
    const key = db.keys[index];
    const attached = db.users.filter((u) => u.kind === 'ai' && u.keyId === key.id).length;
    if (attached > 0) throw fail(409, 'Remove or reassign its ' + attached + ' AI account(s) first.');
    db.keys.splice(index, 1);
    addLog(actor.name, 'Removed API key “' + key.label + '”.', 'Key');
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route === 'admin/ai-accounts' && method === 'POST') {
    const body = await readJson(req);
    const key = db.keys.find((k) => k.id === body.keyId && k.active);
    if (!key) throw fail(400, 'Add an active API key first.');
    const name = clean(body.name, 24);
    if (name.length < 2) throw fail(400, 'Use at least 2 characters for the AI name.');
    let username;
    if (body.username !== undefined && clean(body.username, 24) !== '') username = validateUsername(body.username);
    else {
      const slug = 'ai-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 18);
      username = ensureUniqueUsername(slug || 'ai-helper');
      if (!username) throw fail(400, 'Could not build a handle from that name. Add a handle.');
    }
    const rank = findRank(body.rank) || findRank('Moderator') || findRank('Member');
    const avatarColor = AI_COLORS.includes(body.avatarColor) ? body.avatarColor : 'sage';
    const ai = {
      id: newId('ai'), kind: 'ai', username, name, email: '', role: 'moderator', rank: rank.name,
      passwordHash: null, aiLeft: 0, joinedAt: nowIso(), timeoutUntil: null,
      bio: clean(body.bio, 160), avatarColor, showAiTag: body.showAiTag !== false, keyId: key.id
    };
    db.users.push(ai);
    addLog(actor.name, 'Created AI moderator ' + ai.name + ' controlled by key “' + key.label + '”.', 'AI');
    await saveDb();
    return json(res, 201, { state: stateFor(actor) });
  }

  if (route.startsWith('admin/ai-accounts/') && method === 'PATCH') {
    const id = decodeURIComponent(route.slice('admin/ai-accounts/'.length));
    const ai = db.users.find((u) => u.id === id && u.kind === 'ai');
    if (!ai) throw fail(404, 'That AI account does not exist.');
    const body = await readJson(req);
    if (body.name !== undefined) {
      const name = clean(body.name, 24);
      if (name.length < 2) throw fail(400, 'Use at least 2 characters for the AI name.');
      ai.name = name;
    }
    if (body.username !== undefined) {
      const username = validateUsername(body.username, ai.id);
      ai.username = username;
    }
    if (body.rank !== undefined) {
      const rank = findRank(body.rank);
      if (!rank) throw fail(400, 'Choose a valid rank.');
      ai.rank = rank.name;
    }
    if (body.keyId !== undefined) {
      const key = db.keys.find((k) => k.id === body.keyId && k.active);
      if (!key) throw fail(400, 'Choose an active API key.');
      ai.keyId = key.id;
    }
    if (body.bio !== undefined) ai.bio = clean(body.bio, 160);
    if (body.avatarColor !== undefined && AI_COLORS.includes(body.avatarColor)) ai.avatarColor = body.avatarColor;
    if (body.showAiTag !== undefined) ai.showAiTag = Boolean(body.showAiTag);
    addLog(actor.name, 'Updated AI moderator ' + ai.name + '.', 'AI');
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route.startsWith('admin/ai-accounts/') && method === 'DELETE') {
    const id = decodeURIComponent(route.slice('admin/ai-accounts/'.length));
    const index = db.users.findIndex((u) => u.id === id && u.kind === 'ai');
    if (index < 0) throw fail(404, 'That AI account does not exist.');
    const ai = db.users[index];
    db.users.splice(index, 1);
    addLog(actor.name, 'Deleted AI moderator ' + ai.name + '.', 'AI');
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  if (route.startsWith('admin/tickets/') && method === 'PATCH') {
    const id = decodeURIComponent(route.slice('admin/tickets/'.length));
    const ticket = db.tickets.find((t) => t.id === id);
    if (!ticket) throw fail(404, 'That ticket does not exist.');
    const body = await readJson(req);
    if (body.status === 'resolved') {
      ticket.status = 'resolved';
      addLog(actor.name, 'Resolved support ticket: ' + ticket.subject + '.', 'Support');
    } else {
      ticket.status = 'open';
      addLog(actor.name, 'Reopened support ticket: ' + ticket.subject + '.', 'Support');
    }
    await saveDb();
    return json(res, 200, { state: stateFor(actor) });
  }

  /* ----- AI agent API (Bearer key) ----- */
  if (route.startsWith('ai/')) {
    if (method === 'POST' && route === 'ai/moderate' && db.settings.aiModeration === false) throw fail(403, 'AI moderation is turned off in settings.');
    if (method === 'GET' && route === 'ai/me') {
      const key = bearerKey(req);
      const accounts = db.users.filter((u) => u.kind === 'ai' && u.keyId === key.id).map((u) => ({
        id: u.id, username: u.username, name: u.name, rank: u.rank, bio: u.bio || '', avatarColor: u.avatarColor || '', showAiTag: Boolean(u.showAiTag)
      }));
      return json(res, 200, { key: { label: key.label, provider: key.provider, last4: key.last4 }, accounts });
    }
    if (method === 'POST' && route === 'ai/messages') {
      const key = bearerKey(req);
      const body = await readJson(req);
      const ai = findAiForActor(key, body.account);
      const channelKey = findChannelKey(body.channel);
      if (!channelKey) throw fail(404, 'That channel does not exist.');
      const text = clean(body.text, 400);
      if (!text) throw fail(400, 'Write a message first.');
      const message = {
        id: newId('m'), channel: channelKey, authorId: ai.id, name: ai.name, tag: ai.rank, time: fmtTime(),
        text, createdAt: nowIso(), deleted: false, isAi: true, showAiTag: Boolean(ai.showAiTag), avatarColor: ai.avatarColor || ''
      };
      db.messages[channelKey].push(message);
      await saveDb();
      return json(res, 201, { message: messageForClient(message) });
    }
    if (method === 'POST' && route === 'ai/moderate') {
      const key = bearerKey(req);
      const body = await readJson(req);
      const ai = findAiForActor(key, body.account);
      const action = String(body.action || '');
      if (action === 'delete_message') {
        const found = findMessage(String(body.messageId || ''));
        if (!found) throw fail(404, 'That message no longer exists.');
        if (found.message.deleted) throw fail(400, 'That message is already removed.');
        const msgAuthor = found.message.authorId ? findClientUser(found.message.authorId) : null;
        if (msgAuthor && isOwner(msgAuthor)) throw fail(403, 'AI moderators ignore the owner.');
        found.message.deleted = true;
        found.message.deletedBy = ai.name;
        found.message.deletedAt = nowIso();
        db.reports.forEach((r) => {
          if (r.messageId === found.message.id && r.status === 'open') { r.status = 'resolved'; r.resolvedBy = ai.name; r.resolution = 'Message removed'; }
        });
        addLog(ai.name, 'Removed a message by ' + (found.message.name || 'a member') + ' in #' + found.channel + '.', 'AI');
        await saveDb();
        return json(res, 200, { ok: true, message: 'Message removed.' });
      }
      if (action === 'timeout') {
        const target = findClientUser(String(body.userId || ''));
        if (!target || target.kind !== 'human') throw fail(404, 'That member does not exist.');
        if (isOwner(target) || target.role === 'owner') throw fail(403, 'AI moderators ignore the owner.');
        const minutes = Math.max(1, Math.min(43200, Math.floor(Number(body.minutes) || 10)));
        target.timeoutUntil = new Date(Date.now() + minutes * 60000).toISOString();
        addLog(ai.name, 'Timed out ' + target.name + ' for ' + minutes + ' minutes.', 'AI');
        await saveDb();
        return json(res, 200, { ok: true, message: target.name + ' is timed out.' });
      }
      if (action === 'resolve_report') {
        const report = db.reports.find((r) => r.id === String(body.reportId || ''));
        if (!report) throw fail(404, 'That report does not exist.');
        const status = body.status === 'dismissed' ? 'dismissed' : 'resolved';
        report.status = status;
        report.resolvedBy = ai.name;
        report.resolution = status === 'dismissed' ? 'Dismissed' : 'Resolved';
        addLog(ai.name, (status === 'dismissed' ? 'Dismissed' : 'Resolved') + ' a report from ' + report.reporterName + '.', 'AI');
        await saveDb();
        return json(res, 200, { ok: true, message: 'Report ' + status + '.' });
      }
      throw fail(400, 'Unknown moderation action.');
    }
    throw fail(404, 'Unknown AI endpoint.');
  }

  throw fail(404, 'Unknown API route.');
}

function initialsOf(name) {
  const text = String(name || '').trim();
  return text ? text.charAt(0).toUpperCase() : '?';
}
function bearerKey(req) {
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw fail(401, 'Send an API key as Authorization: Bearer <key>.');
  const hash = sha256(match[1].trim());
  const hashBuf = Buffer.from(hash, 'hex');
  const key = db.keys.find((k) => k.active && crypto.timingSafeEqual(Buffer.from(k.keyHash, 'hex'), hashBuf));
  if (!key) throw fail(401, 'That API key is not valid or has been removed.');
  return key;
}
function findAiForActor(key, accountRef) {
  const ref = String(accountRef || '').trim().toLowerCase();
  if (!ref) throw fail(400, 'Add the AI account id or handle.');
  const ai = db.users.find((u) => u.kind === 'ai' && u.keyId === key.id && (u.id.toLowerCase() === ref || u.username.toLowerCase() === ref));
  if (!ai) throw fail(403, 'That AI account is not controlled by this key.');
  return ai;
}

/* ---------- Static files ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2'
};
function serveStatic(req, res, pathname) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'ngrok-skip-browser-warning, Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'Content-Type': 'text/plain' }); res.end('Method not allowed'); return; }
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { res.writeHead(400); res.end('Bad request'); return; }
  if (rel === '/') rel = '/index.html';
  if (rel.startsWith('/data') || rel.includes('/.') || rel === '/server.mjs') { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
  const ext = path.extname(rel).toLowerCase();
  if (!MIME[ext]) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
  const filePath = path.normalize(path.join(ROOT, rel));
  if (!filePath.startsWith(ROOT + path.sep)) { res.writeHead(403, { 'Content-Type': 'text/plain' }); res.end('Forbidden'); return; }
  fs.readFile(filePath, (error, data) => {
    if (error) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[ext], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') res.end(); else res.end(data);
  });
}

/* ---------- SteezyStunter proxy ---------- */
const STEEZY_ORIGIN = 'https://steezystunter.netlify.app';
const STEEZY_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
async function fetchSteezyText(rel, signal) {
  const target = new URL(rel, STEEZY_ORIGIN + '/');
  if (target.origin !== STEEZY_ORIGIN) throw new Error('Bad SteezyStunter asset path');
  const response = await fetch(target, { redirect: 'follow', signal, headers: { 'User-Agent': STEEZY_UA } });
  if (!response.ok) throw new Error('SteezyStunter HTTP ' + response.status);
  return await response.text();
}
async function buildSteezyBundle() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    let html = await fetchSteezyText('/', controller.signal);
    const links = [...html.matchAll(/<link\b[^>]*\brel=["']stylesheet["'][^>]*>/gi)];
    for (const match of links) {
      const tag = match[0];
      const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
      if (!hrefMatch) continue;
      const href = hrefMatch[1];
      if (/^(?:https?:)?\/\//i.test(href) || href.startsWith('data:')) continue;
      const css = await fetchSteezyText(href, controller.signal);
      const safeCss = css.replace(/<\/style/gi, '<\\/style');
      html = html.replace(tag, () => '<style data-steezy-source="' + href.replace(/"/g, '') + '">' + safeCss + '</style>');
    }
    const scripts = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/gi)];
    for (const match of scripts) {
      const tag = match[0];
      const src = match[1];
      if (/^(?:https?:)?\/\//i.test(src) || src.startsWith('data:')) continue;
      const js = await fetchSteezyText(src, controller.signal);
      const safeJs = js.replace(/<\/script/gi, '<\\/script');
      const openTag = (tag.match(/^<script\b[^>]*>/i) || ['<script>'])[0].replace(/\s+src=["'][^"']*["']/i, '');
      html = html.replace(tag, () => openTag + safeJs + '</script>');
    }
    return html;
  } finally {
    clearTimeout(timer);
  }
}
async function serveSteezy(req, res, url) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'ngrok-skip-browser-warning, Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'Content-Type': 'text/plain' }); res.end('Method not allowed'); return; }
  if (url.pathname === '/steezy/bundle') {
    try {
      const html = await buildSteezyBundle();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') res.end(); else res.end(html);
    } catch (error) {
      const timedOut = error && error.name === 'AbortError';
      const message = '<!doctype html><meta charset="utf-8"><body style="margin:0;background:#08090a;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh">' + (timedOut ? 'SteezyStunter took too long to load. Press Reload to try again.' : 'Could not open SteezyStunter. Press Reload to try again.') + '</body>';
      res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
      if (req.method === 'HEAD') res.end(); else res.end(message);
    }
    return;
  }
  if (url.pathname === '/steezy') { res.writeHead(302, { Location: '/steezy/' + url.search }); res.end(); return; }
  let target;
  try {
    const rel = url.pathname.slice('/steezy'.length) || '/';
    target = new URL(rel + url.search, STEEZY_ORIGIN + '/');
  } catch { res.writeHead(400, { 'Content-Type': 'text/plain' }); res.end('Bad request'); return; }
  if (target.origin !== STEEZY_ORIGIN) { res.writeHead(400, { 'Content-Type': 'text/plain' }); res.end('Bad request'); return; }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const upstream = await fetch(target, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': STEEZY_UA }
    });
    if (upstream.url && new URL(upstream.url).origin !== STEEZY_ORIGIN) { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('Could not open SteezyStunter.'); return; }
    const body = Buffer.from(await upstream.arrayBuffer());
    const type = upstream.headers.get('content-type') || 'application/octet-stream';
    res.writeHead(upstream.status || 200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff'
    });
    if (req.method === 'HEAD' || upstream.status === 204 || upstream.status === 304) res.end(); else res.end(body);
  } catch (error) {
    if (!res.headersSent) {
      const message = error && error.name === 'AbortError' ? '<!doctype html><meta charset="utf-8"><body style="margin:0;background:#08090a;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh">SteezyStunter took too long to load. Press Reload to try again.</body>' : '<!doctype html><meta charset="utf-8"><body style="margin:0;background:#08090a;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh">Could not open SteezyStunter. Press Reload to try again.</body>';
      res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(message);
    }
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Server ---------- */
async function requestHandler(req, res) {
  const url = new URL(req.url || '/', 'http://' + (req.headers.host || '127.0.0.1'));
  try {
    if (url.pathname === '/steezy' || url.pathname.startsWith('/steezy/')) await serveSteezy(req, res, url);
    else if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else serveStatic(req, res, url.pathname);
  } catch (error) {
    const status = error && error.status ? error.status : 500;
    if (status >= 500) console.error('[silicon]', error);
    if (!res.headersSent) json(res, status, { error: error && error.message ? error.message : 'Server error.' });
    else res.end();
  }
}

/* Vercel serves the static files and sends /api/* here. Reload the shared data before each
   request, and run requests one at a time inside this instance. */
let serverlessChain = Promise.resolve();
export function handleServerless(req, res) {
  const run = serverlessChain.then(async () => {
    try {
      if (REMOTE_DB) {
        db = await loadDb();
        if (migrateLegacySecrets()) await saveDb();
      }
      await requestHandler(req, res);
    } catch (error) {
      console.error('[silicon] Request failed:', error);
      if (!res.headersSent) json(res, 500, { error: 'Server error.' });
      else res.end();
    }
  });
  serverlessChain = run;
  return run;
}

if (!process.env.VERCEL) {
  const server = http.createServer(requestHandler);
  server.listen(PORT, HOST, () => {
    console.log('Silicon server running at http://' + HOST + ':' + PORT);
    console.log(REMOTE_DB ? 'Data store: Upstash Redis (' + REDIS_KEY + ')' : 'Data file: ' + DB_FILE);
  });
}
