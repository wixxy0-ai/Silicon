/* Silicon workspace — server-backed app logic. */
(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const AI_CAP = 125;
  const STORE_KEY = 'silicon.app.v1';
  const TOKEN_KEY = 'silicon.session.token.v1';
  const API_BASE = String(window.SILICON_API_BASE || '').trim().replace(/\/+$/, '');
  const getStoredToken = () => { try { return window.localStorage.getItem(TOKEN_KEY) || ''; } catch (error) { return ''; } };
  const setStoredToken = (token) => {
    try {
      if (token) window.localStorage.setItem(TOKEN_KEY, String(token));
      else window.localStorage.removeItem(TOKEN_KEY);
    } catch (error) { /* storage may be blocked */ }
  };
  const OWNER_EMAIL = 'wixxy0@gmail.com';
  const VIEW_TITLES = { home: 'Home', chat: 'Chat', games: 'Games', browser: 'Browser', ai: 'Silicon AI', ranks: 'Ranks', settings: 'Settings', support: 'Support', admin: 'Manage' };
  const SUPPORT_TOPICS = [
    ['account help', 'Account help'], ['chat', 'Chat'], ['games', 'Games'],
    ['browser', 'Browser'], ['safety', 'Safety'], ['other', 'Other']
  ];
  const RANK_BY_ROLE = { owner: 'Founder', host: 'Host', member: 'Member', guest: 'Guest' };
  const ROLE_LABEL = { owner: 'Owner', host: 'Host', member: 'Member', guest: 'Guest', moderator: 'Moderator' };
  const AVATAR_COLORS = { sage: '#6f9f73', amber: '#d3924a', oxblood: '#9a382e', violet: '#7c6bb0', slate: '#65788a', rose: '#b86a7c' };
  const AVATAR_KEYS = Object.keys(AVATAR_COLORS);

  const CHANNELS = {
    lobby: { title: 'lobby', sub: 'General talk, links, and quiet hellos.', messages: [] },
    introductions: { title: 'introductions', sub: 'One hello, so we know who is in the room.', messages: [] },
    'off-topic': { title: 'off-topic', sub: 'Tea, weather, and other small things.', messages: [] },
    links: { title: 'links', sub: 'Things worth reading, kept short.', messages: [] }
  };

  const state = {
    profile: null,
    authMode: 'login',
    authBusy: false,
    authTimer: 0,
    view: 'home',
    chatChannel: 'lobby',
    chatMessages: {},
    channels: {},
    members: [],
    ranks: [],
    reports: [],
    logs: [],
    tickets: [],
    myTickets: [],
    keys: [],
    stats: {},
    ai: {},
    peopleOpen: true,
    aiMsgs: [],
    aiThreadTitle: 'New chat',
    aiBusy: false,
    aiRun: 0,
    aiTimer: 0,
    supportBusy: false,
    announcements: [],
    settings: { aiModeration: true },
    gamesFilter: 'All',
    gamesSearch: '',
    clearArmed: false,
    clearTimer: 0,
    chatBusy: false,
    adminTab: 'modmenu',
    adminModChannel: 'lobby',
    adminAiEditId: null,
    adminRankEditId: null
  };

  const auth = $('[data-auth]');
  const shell = $('[data-shell]');
  const toastEl = $('[data-app-toast]');
  let toastTimer = 0;

  /* ---------- Small helpers ---------- */
  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove('is-visible'), 2800);
  }

  function escapeHTML(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  function initials(name) {
    const trimmed = String(name || '').trim();
    return trimmed ? trimmed.charAt(0).toUpperCase() : '?';
  }

  function timeGreeting() {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }

  function greetingFor(profile) {
    const base = timeGreeting();
    if (profile.guest) return base + '.';
    const cleanName = String(profile.name || '').replace(/[.!?]+$/, '').trim();
    return cleanName ? base + ', ' + cleanName + '.' : base + '.';
  }

  function dateLine() {
    try {
      return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
    } catch (error) {
      return 'Wednesday, 16 December 2026';
    }
  }

  function dayLabel() {
    try {
      return 'Today · ' + new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' }).format(new Date());
    } catch (error) {
      return 'Today · 16 December';
    }
  }

  function clockTime() {
    try {
      return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    } catch (error) {
      return '18:00';
    }
  }

  /* ---------- Profile & API ---------- */
  function normalizeProfile(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const role = Object.prototype.hasOwnProperty.call(RANK_BY_ROLE, source.role) ? source.role : 'member';
    const fallbackName = role === 'guest' ? 'Guest' : 'Member';
    const username = String(source.username || (role === 'guest' ? 'guest' : 'member')).replace(/[^a-z0-9._-]/gi, '').toLowerCase().slice(0, 24) || 'member';
    const name = String(source.name || fallbackName).replace(/\s+/g, ' ').trim().slice(0, 24) || fallbackName;
    const rawLeft = Number(source.aiLeft);
    const rank = String(source.rank || RANK_BY_ROLE[role] || 'Member').trim().slice(0, 24) || RANK_BY_ROLE[role] || 'Member';
    const email = String(source.email || '').trim().toLowerCase().slice(0, 80);
    const owner = role !== 'guest' && (Boolean(source.isOwner) || (role === 'owner' && email === OWNER_EMAIL));
    return {
      id: String(source.id || (role === 'guest' ? 'guest' : '')),
      username,
      name,
      email,
      role,
      rank,
      guest: role === 'guest',
      isAi: false,
      isOwner: owner,
      aiLeft: owner ? AI_CAP : (Number.isFinite(rawLeft) ? Math.max(0, Math.min(AI_CAP, Math.floor(rawLeft))) : (role === 'guest' ? 0 : AI_CAP)),
      joinedAt: typeof source.joinedAt === 'string' ? source.joinedAt : new Date().toISOString(),
      bio: String(source.bio || '').slice(0, 160),
      avatarColor: String(source.avatarColor || '')
    };
  }

  function isOwner(profile = state.profile) {
    return Boolean(profile && !profile.guest && (profile.isOwner || (profile.role === 'owner' && String(profile.email || '').toLowerCase() === OWNER_EMAIL)));
  }

  function isStaff(profile = state.profile) {
    return Boolean(profile && !profile.guest && (isOwner(profile) || profile.role === 'host'));
  }

  function clearLegacyStorage() {
    try { window.localStorage.removeItem(STORE_KEY); } catch (error) { /* ignore */ }
  }

  async function api(path, options = {}) {
    const opts = { method: options.method || 'GET', credentials: API_BASE ? 'omit' : 'same-origin', headers: {} };
    if (API_BASE) opts.headers['ngrok-skip-browser-warning'] = 'true';
    const token = getStoredToken();
    if (token) opts.headers.Authorization = 'Bearer ' + token;
    if (options.body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(options.body);
    }
    const url = API_BASE && path.charAt(0) === '/' ? API_BASE + path : path;
    let response;
    try {
      response = await fetch(url, opts);
    } catch (error) {
      throw new Error(API_BASE
        ? 'Cannot reach the Silicon server. The laptop server may be offline.'
        : 'Cannot reach the Silicon server. Make sure it is running.');
    }
    let data = null;
    try { data = await response.json(); } catch (error) { /* empty response */ }
    if (!response.ok) {
      const err = new Error((data && data.error) || 'Request failed. Try again.');
      err.status = response.status;
      err.data = data;
      throw err;
    }
    return data || {};
  }

  function avatarColorKey(user) {
    if (!user) return 'sage';
    if (AVATAR_COLORS[user.avatarColor]) return user.avatarColor;
    if (user.isAi) return 'sage';
    const seed = String(user.id || user.username || user.name || 'silicon').toLowerCase();
    let hash = 0;
    for (let i = 0; i < seed.length; i += 1) hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
    return AVATAR_KEYS[Math.abs(hash) % AVATAR_KEYS.length];
  }

  function colorHex(user) {
    return AVATAR_COLORS[avatarColorKey(user)] || AVATAR_COLORS.sage;
  }

  function avatarCSS(user) {
    const color = colorHex(user);
    return '--avatar:' + color + ';background:linear-gradient(145deg,' + color + ',rgba(0,0,0,.45));border-color:' + color + ';color:#fff';
  }

  function avatarStyle(user) {
    return ' style="' + avatarCSS(user) + '"';
  }

  function userIdOf(user) {
    return user && user.id ? user.id : '';
  }

  /* ---------- Auth ---------- */
  function setAuthMode(mode) {
    const next = mode === 'signup' ? 'signup' : 'login';
    state.authMode = next;
    const signup = next === 'signup';
    $$('[data-auth-tab]').forEach((tab) => {
      const active = tab.dataset.authTab === next;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    const title = $('[data-auth-title]');
    const sub = $('[data-auth-sub]');
    const label = $('[data-auth-submit-label]');
    if (title) title.textContent = signup ? 'Make your account.' : 'Welcome back.';
    if (sub) sub.textContent = signup
      ? 'Create an account with a username and password. Email is optional and never used to sign in.'
      : 'Sign in to your Silicon account. Your session stays on this server.';
    if (label) label.textContent = signup ? 'Create account' : 'Enter Silicon';
    $$('[data-signup-only]').forEach((field) => { field.hidden = !signup; });
    const password = $('[data-auth-password]');
    if (password) password.setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
    hideAuthError();
  }

  function showAuthError(message) {
    const box = $('[data-auth-error]');
    if (!box) return;
    box.textContent = message;
    box.hidden = false;
  }

  function hideAuthError() {
    const box = $('[data-auth-error]');
    if (!box) return;
    box.hidden = true;
    box.textContent = '';
  }

  function resetAuthControls() {
    const submit = $('[data-auth-submit]');
    const label = $('[data-auth-submit-label]');
    const guest = $('[data-guest-enter]');
    if (submit) submit.disabled = false;
    if (label) label.textContent = state.authMode === 'signup' ? 'Create account' : 'Enter Silicon';
    if (guest) guest.disabled = false;
  }

  function togglePassword() {
    const input = $('[data-auth-password]');
    const button = $('[data-auth-reveal]');
    if (!input || !button) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.textContent = show ? 'Hide' : 'Show';
    button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }

  function setAuthBusy(busy, signup) {
    state.authBusy = busy;
    const submit = $('[data-auth-submit]');
    const label = $('[data-auth-submit-label]');
    const guest = $('[data-guest-enter]');
    if (submit) submit.disabled = busy;
    if (guest) guest.disabled = busy;
    if (label) label.textContent = busy ? (signup ? 'Creating…' : 'Opening…') : (signup ? 'Create account' : 'Enter Silicon');
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    if (state.authBusy) return;
    hideAuthError();
    const usernameInput = $('[data-auth-username]');
    const passwordInput = $('[data-auth-password]');
    const emailInput = $('[data-auth-email]');
    const ageBox = $('[data-auth-age]');
    const termsBox = $('[data-auth-terms]');
    const username = (usernameInput?.value || '').trim();
    const password = passwordInput?.value || '';
    const email = (emailInput?.value || '').trim();
    const signup = state.authMode === 'signup';

    if (username.length < 2) { showAuthError('Use at least 2 characters for your username.'); usernameInput?.focus(); return; }
    if (!/[a-z0-9]/i.test(username)) { showAuthError('Use letters or numbers in your username.'); usernameInput?.focus(); return; }
    if (password.length < 6) { showAuthError('Use at least 6 characters for your password.'); passwordInput?.focus(); return; }
    if (signup && email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showAuthError('Enter a valid email, or leave it empty.'); emailInput?.focus(); return; }
    if (signup && !ageBox?.checked) { showAuthError('Confirm that you are 13 or older.'); ageBox?.focus(); return; }
    if (signup && !termsBox?.checked) { showAuthError('Agree to the Terms and Privacy Policy to create an account.'); termsBox?.focus(); return; }

    setAuthBusy(true, signup);
    try {
      const payload = await api(signup ? '/api/auth/signup' : '/api/auth/login', {
        method: 'POST',
        body: signup ? { username, password, email, ageConfirm: true, acceptTerms: true } : { username, password }
      });
      setAuthBusy(false, signup);
      setStoredToken(payload.token || '');
      if (usernameInput) usernameInput.value = '';
      if (passwordInput) passwordInput.value = '';
      if (emailInput) emailInput.value = '';
      if (ageBox) ageBox.checked = false;
      if (termsBox) termsBox.checked = false;
      enterApp(payload.profile, payload.state);
    } catch (error) {
      setAuthBusy(false, signup);
      showAuthError(error.message || 'Could not sign in.');
      if (/password/i.test(error.message || '')) passwordInput?.focus();
      else usernameInput?.focus();
    }
  }

  async function handleGuestEnter() {
    if (state.authBusy) return;
    hideAuthError();
    setAuthBusy(true, false);
    try {
      const payload = await api('/api/auth/guest', { method: 'POST' });
      setAuthBusy(false, state.authMode === 'signup');
      setStoredToken(payload.token || '');
      enterApp(payload.profile, payload.state);
    } catch (error) {
      setAuthBusy(false, state.authMode === 'signup');
      showAuthError(error.message || 'Guest mode is not available.');
    }
  }

  async function signOut(message) {
    const wasGuest = Boolean(state.profile && state.profile.guest);
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (error) { /* session cookie still clears on next login */ }
    leaveToAuth(message || (wasGuest ? 'Left guest mode.' : 'Signed out.'));
  }

  function initAuth() {
    $$('[data-auth-tab]').forEach((tab) => tab.addEventListener('click', () => setAuthMode(tab.dataset.authTab)));
    $('[data-auth-form]')?.addEventListener('submit', handleAuthSubmit);
    $('[data-auth-reveal]')?.addEventListener('click', togglePassword);
    $('[data-guest-enter]')?.addEventListener('click', handleGuestEnter);
    $$('[data-signout]').forEach((button) => button.addEventListener('click', () => { if (!button.disabled) signOut(); }));
    $$('[data-guest-login]').forEach((button) => button.addEventListener('click', async () => {
      try { await api('/api/auth/logout', { method: 'POST' }); } catch (error) { /* ignore */ }
      leaveToAuth('Sign in to join the room.');
    }));
    setAuthMode('login');
  }

  function applyServerState(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.me) state.profile = normalizeProfile(payload.me);
    if (Array.isArray(payload.users)) state.members = payload.users;
    if (Array.isArray(payload.ranks)) state.ranks = payload.ranks;
    if (payload.channels && typeof payload.channels === 'object') state.channels = payload.channels;
    if (payload.messages && typeof payload.messages === 'object') state.chatMessages = payload.messages;
    if (Array.isArray(payload.announcements)) state.announcements = payload.announcements;
    if (payload.settings && typeof payload.settings === 'object') state.settings = { aiModeration: payload.settings.aiModeration !== false };
    if (Array.isArray(payload.reports)) state.reports = payload.reports;
    if (Array.isArray(payload.logs)) state.logs = payload.logs;
    if (Array.isArray(payload.tickets)) state.tickets = payload.tickets;
    if (Array.isArray(payload.myTickets)) state.myTickets = payload.myTickets;
    if (payload.ai && typeof payload.ai === 'object') state.ai = payload.ai;
    if (Array.isArray(payload.keys)) state.keys = payload.keys;
    if (payload.stats && typeof payload.stats === 'object') state.stats = payload.stats;
    Object.keys(CHANNELS).forEach((key) => {
      if (!Array.isArray(state.chatMessages[key])) state.chatMessages[key] = [];
      if (!state.channels[key]) state.channels[key] = { title: CHANNELS[key].title, sub: CHANNELS[key].sub, locked: false, slowSeconds: 0 };
    });
    if (!state.channels[state.chatChannel]) state.chatChannel = 'lobby';
    if (isStaff() && state.members.some((u) => u.isAi && u.keyId)) {
      /* no-op — staff data is present in the payload */
    }
  }

  function enterApp(rawProfile, serverState) {
    window.clearTimeout(state.authTimer);
    state.profile = normalizeProfile(rawProfile);
    state.members = [];
    state.ranks = [];
    state.channels = {};
    state.chatMessages = {};
    state.reports = [];
    state.logs = [];
    state.tickets = [];
    state.myTickets = [];
    state.keys = [];
    state.stats = {};
    state.announcements = [];
    state.settings = { aiModeration: true };
    state.ai = {};
    state.supportBusy = false;
    state.adminTab = 'modmenu';
    state.adminModChannel = 'lobby';
    state.adminAiEditId = null;
    state.adminRankEditId = null;
    clearLegacyStorage();
    if (serverState) applyServerState(serverState);
    auth.hidden = true;
    shell.hidden = false;
    document.body.classList.add('is-signed-in');
    closeRail();
    resetAuthControls();
    hideAuthError();
    resetSession();
    renderUserUI();
    window.scrollTo(0, 0);

    const requested = currentHash();
    if (requested && Object.prototype.hasOwnProperty.call(VIEW_TITLES, requested) && !(requested === 'admin' && !isStaff())) {
      routeTo(requested, { updateHash: false });
    } else {
      if (requested === 'admin') toast('That page is not available.');
      routeTo('home', { replace: true });
    }
  }

  function leaveToAuth(message) {
    setStoredToken('');
    window.clearTimeout(state.authTimer);
    window.clearTimeout(state.aiTimer);
    window.clearTimeout(state.clearTimer);
    state.authTimer = 0;
    state.aiTimer = 0;
    state.clearTimer = 0;
    state.aiBusy = false;
    state.authBusy = false;
    state.clearArmed = false;
    state.chatBusy = false;
    state.profile = null;
    state.members = [];
    state.ranks = [];
    state.reports = [];
    state.logs = [];
    state.tickets = [];
    state.myTickets = [];
    state.keys = [];
    state.stats = {};
    state.announcements = [];
    state.settings = { aiModeration: true };
    state.ai = {};
    state.supportBusy = false;
    state.channels = {};
    state.chatMessages = {};
    state.adminAiEditId = null;
    state.adminRankEditId = null;
    clearLegacyStorage();
    if (shell) shell.hidden = true;
    if (auth) auth.hidden = false;
    document.body.classList.remove('is-signed-in');
    closeRail();
    history.replaceState(null, '', location.pathname + location.search);
    ['[data-auth-username]', '[data-auth-password]', '[data-auth-email]'].forEach((selector) => {
      const input = $(selector);
      if (input) input.value = '';
    });
    ['[data-auth-age]', '[data-auth-terms]'].forEach((selector) => {
      const box = $(selector);
      if (box) box.checked = false;
    });
    const password = $('[data-auth-password]');
    if (password) password.type = 'password';
    const reveal = $('[data-auth-reveal]');
    if (reveal) { reveal.textContent = 'Show'; reveal.setAttribute('aria-label', 'Show password'); }
    const clearButton = $('[data-clear-data]');
    if (clearButton) clearButton.textContent = 'Clear local data';
    resetAuthControls();
    setAuthMode('login');
    window.scrollTo(0, 0);
    if (message) toast(message);
  }

  async function refreshState(silent) {
    try {
      const payload = await api('/api/state');
      applyServerState(payload);
      renderUserUI();
      setChannel(state.chatChannel, true);
      syncPeoplePanel();
      renderAdmin();
      if (!silent) toast('Synced with the server.');
    } catch (error) {
      if (error.status === 401) return leaveToAuth('Session ended. Sign in again.');
      if (!silent) toast(error.message || 'Could not refresh.');
    }
  }

  /* ---------- Reset per-session UI ---------- */
  function resetSession() {
    window.clearTimeout(state.aiTimer);
    state.aiTimer = 0;
    state.aiRun += 1;
    state.aiBusy = false;
    state.supportBusy = false;
    state.chatChannel = 'lobby';
    state.peopleOpen = true;
    state.aiMsgs = [];
    state.aiThreadTitle = 'New chat';
    state.gamesFilter = 'All';
    state.gamesSearch = '';
    const gameSearch = $('[data-games-search]');
    if (gameSearch) gameSearch.value = '';
    state.clearArmed = false;

    makeChannelMessages();
    setChannel('lobby', true);
    syncPeoplePanel();
    renderAiThread();
    updateAiQuotaUI();
    renderAnnouncements();
    renderGames();
    resetAdminUI();
    const supportForm = $('[data-support-form]');
    if (supportForm) supportForm.reset();
    renderSupportUI();

    const chatInput = $('[data-app-chat-input]');
    if (chatInput) chatInput.value = '';
    const aiInput = $('[data-ai-input]');
    if (aiInput) aiInput.value = '';
    const passwordForm = $('[data-password-form]');
    if (passwordForm) passwordForm.reset();
    const clearButton = $('[data-clear-data]');
    if (clearButton) clearButton.textContent = 'Clear local data';
    state.chatBusy = false;
  }

  /* ---------- Router & sidebar ---------- */
  function currentHash() {
    return (window.location.hash || '').replace('#', '').trim();
  }

  function setHash(view, replace) {
    const target = '#' + view;
    if (window.location.hash === target) return;
    const url = window.location.pathname + window.location.search + target;
    if (replace) history.replaceState({ view }, '', url);
    else history.pushState({ view }, '', url);
  }

  function syncRailActive() {
    $$('.rail__link').forEach((link) => {
      let active = link.dataset.route === state.view;
      if (active && state.view === 'admin' && link.dataset.adminTarget) active = link.dataset.adminTarget === state.adminTab;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  function routeTo(view, options = {}) {
    if (!state.profile) return;
    let target = view;
    if (!Object.prototype.hasOwnProperty.call(VIEW_TITLES, target)) target = 'home';
    if (target === 'admin' && !isStaff()) {
      toast('That page is not available.');
      target = 'home';
      options = Object.assign({}, options, { replace: true });
    }
    state.view = target;
    $$('.view').forEach((section) => section.classList.toggle('is-active', section.dataset.view === target));
    syncRailActive();
    const label = $('[data-page-label]');
    if (label) label.textContent = VIEW_TITLES[target];
    closeRail();
    const viewport = $('[data-viewport]');
    if (viewport) viewport.scrollTop = 0;
    if (options.updateHash !== false) setHash(target, Boolean(options.replace));
    if (target === 'chat') scrollChatToBottom(false);
    if (target === 'ai') scrollAiToBottom(false);
    if (target === 'games') renderGames();
  }

  function openRail() {
    if (!shell || window.innerWidth > 1024) return;
    shell.classList.add('is-rail-open');
    $('[data-rail-open]')?.setAttribute('aria-expanded', 'true');
  }

  function closeRail() {
    if (!shell) return;
    shell.classList.remove('is-rail-open');
    $('[data-rail-open]')?.setAttribute('aria-expanded', 'false');
  }

  function initRouter() {
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('a[data-route]') : null;
      if (!target || !state.profile) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      routeTo(target.dataset.route);
      if (target.dataset.route === 'admin' && target.dataset.adminTarget) selectAdminTab(target.dataset.adminTarget);
    });
    window.addEventListener('popstate', () => {
      if (!state.profile) return;
      const requested = currentHash();
      const valid = requested && Object.prototype.hasOwnProperty.call(VIEW_TITLES, requested);
      routeTo(valid ? requested : 'home', { updateHash: false });
      if (requested === 'admin' && !isStaff()) setHash('home', true);
    });
    $('[data-rail-open]')?.addEventListener('click', openRail);
    $('[data-rail-close]')?.addEventListener('click', closeRail);
    $('[data-rail-scrim]')?.addEventListener('click', closeRail);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeRail();
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 1024) closeRail();
    });
  }

  /* ---------- Shared shell UI ---------- */
  function renderUserUI() {
    const profile = state.profile;
    if (!profile) return;
    const role = ROLE_LABEL[profile.role] || 'Member';
    const roleLine = profile.guest ? 'Guest · read-only chat' : (profile.rank === role ? role : profile.rank + ' · ' + role);

    $$('[data-user-initial]').forEach((node) => { node.textContent = initials(profile.name); node.style.cssText = avatarCSS(profile); });
    $$('[data-user-initial-big]').forEach((node) => { node.textContent = initials(profile.name); node.style.cssText = avatarCSS(profile); });
    $$('[data-user-name]').forEach((node) => { node.textContent = profile.name; });
    $$('[data-user-role]').forEach((node) => { node.textContent = roleLine; });
    $$('[data-role-pill]').forEach((node) => { node.textContent = role; });
    $$('[data-user-initial-big]').forEach((node) => { node.textContent = initials(profile.name); });
    $$('[data-settings-name]').forEach((node) => { node.textContent = profile.name; });
    $$('[data-settings-role]').forEach((node) => { node.textContent = roleLine; });
    $$('[data-settings-role2]').forEach((node) => { node.textContent = role; });
    $$('[data-settings-username]').forEach((node) => { node.textContent = '@' + profile.username; });
    $$('[data-chat-user]').forEach((node) => { node.textContent = profile.name; });
    $$('[data-admin-signedin]').forEach((node) => { node.textContent = profile.name; });
    $$('[data-admin-role]').forEach((node) => { node.textContent = role; });
    $$('[data-greeting]').forEach((node) => { node.textContent = greetingFor(profile); });
    $$('[data-ai-greeting]').forEach((node) => { node.textContent = greetingFor(profile); });
    $$('[data-home-date]').forEach((node) => { node.textContent = dateLine(); });

    $$('[data-staff-only]').forEach((node) => { node.hidden = !isStaff(profile); });
    $$('[data-settings-member-fields]').forEach((node) => { node.hidden = profile.guest; });
    $$('[data-settings-password]').forEach((node) => { node.hidden = profile.guest; });
    $$('[data-settings-guest]').forEach((node) => { node.hidden = !profile.guest; });
    const deleteAccount = $('[data-delete-account]');
    if (deleteAccount) deleteAccount.hidden = profile.guest;

    const seatCount = state.members.filter((user) => user.kind !== 'ai' && user.role !== 'guest').length;
    const gameTotal = window.SILICON_GAMES && Array.isArray(window.SILICON_GAMES.games) ? window.SILICON_GAMES.games.length : 0;
    $$('[data-home-seats]').forEach((node) => { node.textContent = seatCount + (seatCount === 1 ? ' account' : ' accounts') + (gameTotal ? ' · ' + gameTotal + ' games' : ''); });
    $$('[data-games-count]').forEach((node) => { node.textContent = gameTotal ? gameTotal + ' games' : 'Games'; });
    $$('[data-games-count-top]').forEach((node) => { node.textContent = gameTotal ? gameTotal + ' games' : 'Games'; });
    $$('[data-games-total]').forEach((node) => { node.textContent = String(gameTotal); });
    $$('[data-games-count-text]').forEach((node) => { node.textContent = gameTotal + ' games in the pack'; });
    renderRanksList();
    renderPeoplePanel();
    renderAdmin();
    renderSupportUI();
    renderAnnouncements();
    renderGames();

    const nameInput = $('[data-settings-name-input]');
    if (nameInput) nameInput.value = profile.guest ? '' : profile.name;
    const emailInput = $('[data-settings-email-input]');
    if (emailInput) {
      emailInput.value = profile.guest ? '' : profile.email;
      const locked = isOwner(profile);
      emailInput.readOnly = locked;
      emailInput.title = locked ? 'The owner email is locked to ' + OWNER_EMAIL + '.' : '';
    }

    updateChatComposer();
    updateAiQuotaUI();
    renderRank(profile.rank);
  }

  function updateAiQuotaUI() {
    const profile = state.profile;
    if (!profile) return;
    const owner = isOwner(profile);
    const left = profile.aiLeft;
    const quotaText = owner ? 'Unlimited' : left + ' left';
    const percent = owner ? 1 : Math.max(0, Math.min(1, left / AI_CAP));

    $$('[data-ai-quota-text]').forEach((node) => { node.textContent = quotaText; });
    $$('[data-ai-sidebar-text]').forEach((node) => { node.textContent = quotaText; });
    $$('[data-ai-meter]').forEach((node) => { node.style.transform = 'scaleX(' + percent + ')'; });
    $$('[data-home-ai-meta]').forEach((node) => { node.textContent = owner ? 'Owner · unlimited' : left + ' messages left'; });
    $$('[data-home-ai-foot]').forEach((node) => { node.textContent = owner ? 'Owner: no cap, no AI filter' : 'AI: ' + left + ' messages left'; });
    $$('[data-ai-sidebar-note]').forEach((node) => { node.textContent = owner ? 'Owner · no cap, no filter' : '125 messages this cycle'; });
    $$('[data-ai-quota-note]').forEach((node) => { node.textContent = owner ? 'Owner mode: no message limit and no AI filter.' : '125 messages per person.'; });

    const limited = !owner && left <= 0;
    const input = $('[data-ai-input]');
    if (input) {
      input.disabled = limited;
      input.placeholder = limited ? 'Message limit reached — resets next cycle' : 'Ask anything…';
    }
    const form = $('[data-ai-form]');
    const send = form ? form.querySelector('button[type="submit"]') : null;
    if (send) send.disabled = limited;
    const ai = state.ai || {};
    const connected = Boolean(ai.configured);
    const note = $('[data-ai-compose-note]');
    if (note) {
      const ownerMode = owner ? ' Owner mode: no message cap and no AI filter.' : '';
      if (limited) note.textContent = 'You have used all 125 messages for this cycle.';
      else if (!connected) note.textContent = (isStaff(profile) ? 'Silicon AI is not connected. Add a Google Gemini key in Manage → AI accounts.' : 'Silicon AI is not connected yet.') + ownerMode;
      else note.textContent = 'Connected to Google Gemini. Silicon AI can make mistakes.' + (owner ? ownerMode : ' Messages are limited to 125 per person.');
    }
  }

  /* ---------- Chat ---------- */
  function makeChannelMessages() {
    Object.keys(CHANNELS).forEach((key) => {
      if (!Array.isArray(state.chatMessages[key])) state.chatMessages[key] = [];
    });
  }

  function updateChatComposer() {
    const profile = state.profile;
    if (!profile) return;
    const guest = profile.role === 'guest';
    const meta = state.channels[state.chatChannel] || {};
    const locked = Boolean(meta.locked) && !isStaff(profile);
    const note = $('[data-chat-guest-note]');
    if (note) note.hidden = !guest;
    const channel = CHANNELS[state.chatChannel] || CHANNELS.lobby;
    const input = $('[data-app-chat-input]');
    if (input) {
      input.disabled = guest || locked;
      const placeholder = guest ? 'Sign in to send messages' : locked ? 'Channel locked' : 'Message #' + (meta.title || channel.title);
      input.placeholder = placeholder;
      input.setAttribute('aria-label', placeholder);
    }
    const form = $('[data-app-chat-form]');
    if (form) {
      const send = form.querySelector('button[type="submit"]');
      if (send) send.disabled = guest || locked;
      const attach = form.querySelector('[data-toast-btn]');
      if (attach) attach.disabled = guest || locked;
    }
  }

  function renderChatMessages(mode) {
    const box = $('[data-app-chat-messages]');
    if (!box) return;
    const messages = state.chatMessages[state.chatChannel] || [];
    const appendMode = mode === 'append';
    const me = state.profile;
    const staff = isStaff();
    let previousName = '';
    let html = '<div class="chat-day"><span>' + escapeHTML(dayLabel()) + '</span></div>';

    if (!messages.length) {
      box.innerHTML = html + '<div class="chat-empty"><strong>No messages yet.</strong><span>Start the conversation in #' + escapeHTML(state.chatChannel) + '.</span></div>';
      return;
    }

    messages.forEach((message, index) => {
      const followup = index > 0 && previousName === message.name;
      let classes = 'chat-msg';
      if (followup) classes += ' is-followup';
      if (message.deleted) classes += ' is-deleted';
      if (message.notice) classes += ' is-notice';
      if (appendMode) classes += index === messages.length - 1 ? ' is-new' : ' is-plain';
      const delay = appendMode ? 0 : Math.min(index, 8);
      const isOwn = Boolean(me && message.authorId && message.authorId === me.id);
      const colorKey = message.avatarColor || message.color;
      const color = AVATAR_COLORS[message.color] || AVATAR_COLORS[colorKey] || colorHex({ avatarColor: colorKey, isAi: message.isAi, id: message.authorId, name: message.name });
      const avatarClass = message.isAi ? 'avatar--dim' : (isOwn || message.tag === 'Founder' ? 'avatar--self' : 'avatar--dim');
      const style = avatarStyle({ isAi: Boolean(message.isAi), avatarColor: colorKey, id: message.authorId, name: message.name });
      const tag = message.tag ? '<span class="tiny-pill">' + escapeHTML(message.tag) + '</span>' : '';
      const aiTag = message.isAi && message.showAiTag ? '<span class="tiny-pill tiny-pill--ai">AI</span>' : '';
      let tools = '';
      if (message.id && !message.deleted) {
        const author = message.authorId ? state.members.find((user) => user.id === message.authorId) : null;
        const ownerMessage = Boolean(author && author.role === 'owner');
        if (staff && (!ownerMessage || isOwner(me))) tools = '<button type="button" class="chat-msg__tool" data-mod-delete-msg="' + escapeHTML(message.id) + '" title="Remove this message">Remove</button>';
        else if (me && !me.guest && !isOwn) tools = '<button type="button" class="chat-msg__tool" data-report-msg="' + escapeHTML(message.id) + '" title="Report this message">Report</button>';
      }
      html += '<article class="' + classes + '" data-message-id="' + escapeHTML(message.id || '') + '" style="--i:' + delay + ';--msg-color:' + color + '">' +
        '<span class="avatar chat-msg__avatar ' + avatarClass + '"' + style + ' aria-hidden="true">' + escapeHTML(initials(message.name)) + '</span>' +
        '<div class="chat-msg__body">' +
          '<div class="chat-msg__head"><span class="chat-msg__name">' + escapeHTML(message.name) + '</span>' + tag + aiTag + '<span class="chat-msg__time">' + escapeHTML(message.time) + '</span>' + (tools ? '<span class="chat-msg__tools">' + tools + '</span>' : '') + '</div>' +
          '<p class="chat-msg__text">' + escapeHTML(message.text) + '</p>' +
        '</div>' +
      '</article>';
      previousName = message.name;
    });

    box.innerHTML = html;
  }

  function scrollChatToBottom(smooth) {
    const box = $('[data-app-chat-messages]');
    if (!box) return;
    window.requestAnimationFrame(() => {
      const reduce = reduceMotion.matches;
      if (smooth && !reduce && typeof box.scrollTo === 'function') {
        box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
      } else {
        box.scrollTop = box.scrollHeight;
      }
    });
  }

  function peopleCount() {
    return state.members.filter((user) => user.kind !== 'ai' && user.role !== 'guest').length;
  }

  function renderPeoplePanel() {
    const list = $('.chat-people__list');
    if (!list) return;
    const people = state.members.filter((user) => user.role !== 'guest' && user.kind !== 'guest').slice();
    const order = { owner: 0, host: 1, member: 2 };
    people.sort((a, b) => (order[a.role] == null ? 9 : order[a.role]) - (order[b.role] == null ? 9 : order[b.role]) || String(a.name).localeCompare(String(b.name)));
    const groups = [
      { label: 'Owner', items: people.filter((u) => u.role === 'owner') },
      { label: 'Host', items: people.filter((u) => u.role === 'host') },
      { label: 'AI moderators', items: people.filter((u) => u.isAi) },
      { label: 'Members', items: people.filter((u) => !u.isAi && u.role !== 'owner' && u.role !== 'host') }
    ];
    let html = '';
    groups.forEach((group) => {
      if (!group.items.length) return;
      html += '<p class="side-title">' + group.label + '</p>';
      group.items.forEach((user) => {
        const roleText = user.isAi ? 'Moderator' : (ROLE_LABEL[user.role] || 'Member');
        const line = user.rank && user.rank !== roleText ? user.rank + ' · ' + roleText : roleText;
        const ai = user.isAi && user.showAiTag ? '<span class="tiny-pill tiny-pill--ai">AI</span>' : '';
        const avatarClass = user.isAi ? 'avatar--dim' : (user.role === 'owner' ? 'avatar--self' : 'avatar--dim');
        html += '<div class="person"><span class="avatar ' + avatarClass + '"' + avatarStyle(user) + ' aria-hidden="true">' + escapeHTML(initials(user.name)) + '</span><span class="person__info"><strong style="--user:' + colorHex(user) + '">' + escapeHTML(user.name) + ' ' + ai + '</strong><small>' + escapeHTML(line) + '</small></span><span class="person__sq" aria-hidden="true"></span></div>';
      });
    });
    list.innerHTML = html || '<p class="chat-people__note">No accounts yet.</p>';
    const count = peopleCount();
    $$('[data-app-chat-count]').forEach((node) => { node.textContent = String(count); });
    $$('[data-app-chat-count2]').forEach((node) => { node.textContent = count + ' accounts'; });
  }

  function syncPeoplePanel() {
    const chatShell = $('[data-chat-shell]');
    const toggle = $('[data-chat-people-toggle]');
    const panel = $('#chat-people');
    const open = state.peopleOpen;
    if (chatShell) chatShell.classList.toggle('is-people-hidden', !open);
    if (panel) panel.hidden = !open;
    if (toggle) {
      toggle.setAttribute('aria-pressed', String(open));
      toggle.setAttribute('aria-expanded', String(open));
    }
    renderPeoplePanel();
  }

  function setChannel(channel, silent) {
    const key = Object.prototype.hasOwnProperty.call(CHANNELS, channel) ? channel : 'lobby';
    state.chatChannel = key;
    const data = Object.assign({}, CHANNELS[key], state.channels[key] || {});
    $$('[data-app-channel]').forEach((button) => {
      const active = button.dataset.appChannel === key;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
    const title = $('[data-app-chat-title]');
    if (title) title.textContent = '#' + data.title;
    const sub = $('[data-app-chat-sub]');
    if (sub) {
      const flags = [];
      if (data.locked) flags.push('Locked');
      if (data.slowSeconds > 0) flags.push('Slow mode ' + data.slowSeconds + 's');
      sub.textContent = data.sub + (flags.length ? ' · ' + flags.join(' · ') : '');
    }
    const count = peopleCount();
    $$('[data-app-chat-count]').forEach((node) => { node.textContent = String(count); });
    $$('[data-app-chat-count2]').forEach((node) => { node.textContent = count + ' accounts'; });
    updateChatComposer();
    renderChatMessages('switch');
    if (!silent) scrollChatToBottom(false);
  }

  function initChat() {
    $$('[data-app-channel]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.appChannel === state.chatChannel) return;
        setChannel(button.dataset.appChannel, false);
      });
    });
    const form = $('[data-app-chat-form]');
    const input = $('[data-app-chat-input]');
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!state.profile || state.chatBusy) return;
      if (state.profile.guest) {
        toast('Guests can read chat, but need an account to send.');
        return;
      }
      const text = (input?.value || '').trim();
      if (!text) return;
      state.chatBusy = true;
      try {
        const result = await api('/api/chat/messages', { method: 'POST', body: { channel: state.chatChannel, text } });
        if (result.message) {
          if (!Array.isArray(state.chatMessages[state.chatChannel])) state.chatMessages[state.chatChannel] = [];
          state.chatMessages[state.chatChannel].push(result.message);
          if (input) input.value = '';
          renderChatMessages('append');
          scrollChatToBottom(true);
        }
      } catch (error) {
        if (error.status === 401) return leaveToAuth('Session ended. Sign in again.');
        toast(error.message || 'Could not send that message.');
      } finally {
        state.chatBusy = false;
      }
    });
    const box = $('[data-app-chat-messages]');
    box?.addEventListener('click', async (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const reportButton = target.closest('[data-report-msg]');
      if (reportButton) {
        if (reportButton.disabled) return;
        reportButton.disabled = true;
        try {
          await api('/api/chat/report', { method: 'POST', body: { messageId: reportButton.dataset.reportMsg } });
          reportButton.textContent = 'Reported';
          toast('Report sent to moderators.');
        } catch (error) {
          reportButton.disabled = false;
          toast(error.message || 'Could not send the report.');
        }
        return;
      }
      const removeButton = target.closest('[data-mod-delete-msg]');
      if (removeButton) {
        await runAdminAction(() => api('/api/admin/messages/' + encodeURIComponent(removeButton.dataset.modDeleteMsg), { method: 'DELETE' }), 'Message removed.');
      }
    });
    $('[data-chat-people-toggle]')?.addEventListener('click', () => {
      state.peopleOpen = !state.peopleOpen;
      syncPeoplePanel();
    });
    syncPeoplePanel();
  }

  /* ---------- Silicon AI ---------- */
  function renderAiThread() {
    const welcome = $('[data-ai-welcome]');
    const box = $('[data-ai-messages]');
    const threadTitle = $('[data-ai-thread-title]');
    if (threadTitle) threadTitle.textContent = state.aiMsgs.length ? state.aiThreadTitle : 'New chat';
    if (!welcome || !box) return;

    if (!state.aiMsgs.length && !state.aiBusy) {
      welcome.hidden = false;
      box.hidden = true;
      box.innerHTML = '';
      return;
    }

    welcome.hidden = true;
    box.hidden = false;
    let html = '';
    state.aiMsgs.forEach((message) => {
      if (message.role === 'user') {
        html += '<div class="ai-msg ai-msg--user"><div class="ai-msg__bubble">' + escapeHTML(message.text) + '</div></div>';
      } else {
        html += '<div class="ai-msg ai-msg--ai' + (message.failed ? ' is-error' : '') + '">' +
          '<span class="ai-msg__mark" aria-hidden="true"><svg class="icon"><use href="#i-spark"></use></svg></span>' +
          '<div><span class="ai-msg__who">Silicon AI</span><p class="ai-msg__text">' + escapeHTML(message.text) + '</p></div>' +
        '</div>';
      }
    });
    if (state.aiBusy) {
      html += '<div class="ai-msg ai-msg--ai is-typing" aria-label="Silicon AI is typing">' +
        '<span class="ai-msg__mark" aria-hidden="true"><svg class="icon"><use href="#i-spark"></use></svg></span>' +
        '<div><span class="ai-msg__who">Silicon AI</span><p class="ai-msg__text">Thinking…</p></div>' +
      '</div>';
    }
    box.innerHTML = html;
  }

  function scrollAiToBottom(smooth) {
    const box = $('[data-ai-scroll]');
    if (!box) return;
    window.requestAnimationFrame(() => {
      const reduce = reduceMotion.matches;
      if (smooth && !reduce && typeof box.scrollTo === 'function') {
        box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
      } else {
        box.scrollTop = box.scrollHeight;
      }
    });
  }

  async function submitAi(raw) {
    if (!state.profile || state.aiBusy) return false;
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return false;
    const owner = isOwner();
    const profileRef = state.profile;
    if (!owner && profileRef.aiLeft <= 0) {
      updateAiQuotaUI();
      toast('You have used all 125 AI messages this cycle.');
      return false;
    }
    const runId = state.aiRun + 1;
    state.aiRun = runId;
    state.aiMsgs.push({ role: 'user', text });
    const userCount = state.aiMsgs.reduce((total, message) => total + (message.role === 'user' ? 1 : 0), 0);
    if (userCount === 1) state.aiThreadTitle = text.length > 42 ? text.slice(0, 42) + '…' : text;
    state.aiBusy = true;
    renderAiThread();
    updateAiQuotaUI();
    scrollAiToBottom(false);

    const history = state.aiMsgs
      .filter((message) => !message.failed)
      .slice(-16)
      .map((message) => ({ role: message.role === 'ai' ? 'ai' : 'user', text: message.text }));
    try {
      const result = await api('/api/ai/chat', { method: 'POST', body: { messages: history } });
      if (state.aiRun !== runId || state.profile !== profileRef) return true;
      state.aiBusy = false;
      state.aiMsgs.push({ role: 'ai', text: result.reply || 'No reply came back. Try again.' });
      if (result.profile && result.profile.aiLeft !== undefined && !isOwner(profileRef)) {
        const nextLeft = Number(result.profile.aiLeft);
        if (Number.isFinite(nextLeft)) {
          profileRef.aiLeft = nextLeft;
          if (state.profile === profileRef) state.profile.aiLeft = nextLeft;
        }
      }
      renderAiThread();
      updateAiQuotaUI();
      scrollAiToBottom(true);
      if (!isOwner(profileRef) && profileRef.aiLeft <= 0) toast('That was your last AI message this cycle.');
    } catch (error) {
      if (state.aiRun !== runId || state.profile !== profileRef) return true;
      state.aiBusy = false;
      if (error.status === 401) { leaveToAuth('Session ended. Sign in again.'); return true; }
      state.aiMsgs.push({ role: 'ai', text: error.message || 'Silicon AI could not answer right now.', failed: true });
      renderAiThread();
      updateAiQuotaUI();
      scrollAiToBottom(true);
    }
    return true;
  }

  function initAi() {
    const form = $('[data-ai-form]');
    const input = $('[data-ai-input]');
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const value = (input?.value || '').trim();
      if (!value || state.aiBusy) return;
      if (input) input.value = '';
      await submitAi(value);
    });
    $$('[data-ai-prompt]').forEach((button) => {
      button.addEventListener('click', () => { submitAi(button.dataset.aiPrompt); });
    });
    function resetChat(message) {
      window.clearTimeout(state.aiTimer);
      state.aiTimer = 0;
      state.aiRun += 1;
      state.aiBusy = false;
      state.aiMsgs = [];
      state.aiThreadTitle = 'New chat';
      renderAiThread();
      updateAiQuotaUI();
      const field = $('[data-ai-input]');
      if (field && !field.disabled) field.focus({ preventScroll: true });
      toast(message);
    }
    $('[data-ai-new]')?.addEventListener('click', () => resetChat('New chat started.'));
    $('[data-ai-clear]')?.addEventListener('click', () => {
      if (!state.aiMsgs.length && !state.aiBusy) { toast('Chat is already empty.'); return; }
      resetChat('Chat cleared.');
    });
  }

  /* ---------- Ranks ---------- */
  const RANKS = {
    Founder: { mark: 'F', desc: 'Reserved for the owner. Full access.' },
    Host: { mark: 'H', desc: 'For the people who keep the room warm.' },
    Moderator: { mark: 'M', desc: 'Keeps chat calm. AI moderators use this rank by default.' },
    Member: { mark: 'M', desc: 'A quiet badge. No extra power.' },
    Guest: { mark: 'G', desc: 'Reads chat. Needs an account to join.' }
  };

  function rankFallbackList() {
    return Object.keys(RANKS).map((name, index) => ({ name, desc: RANKS[name].desc, builtin: true, priority: 500 - index * 100, mark: RANKS[name].mark }));
  }

  function rankMeta(name) {
    const list = state.ranks.length ? state.ranks : rankFallbackList();
    const rank = list.find((item) => item.name === name) || { name, desc: 'Custom rank.', mark: initials(name) };
    const holders = state.members.filter((user) => user.rank === name).map((user) => user.name);
    return {
      mark: rank.mark || initials(name),
      desc: rank.desc || 'Custom rank.',
      holders: holders.length ? holders.slice(0, 8).join(', ') + (holders.length > 8 ? '…' : '') : 'No one yet'
    };
  }

  function rankRowTag(rank) {
    const tags = { Founder: 'Owner', Host: 'Host', Moderator: 'Moderator', Member: 'Open', Guest: 'Visitor' };
    return tags[rank.name] || (rank.builtin ? 'Built-in' : 'Custom');
  }

  function renderRanksList() {
    const list = $('.ranks-list');
    if (!list) return;
    const ranks = state.ranks.length ? state.ranks.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0)) : rankFallbackList();
    const current = state.profile ? state.profile.rank : ((ranks[0] && ranks[0].name) || 'Member');
    list.innerHTML = ranks.map((rank, index) => {
      const active = rank.name === current;
      return '<button class="rank-row' + (active ? ' is-active' : '') + '" type="button" data-app-rank="' + escapeHTML(rank.name) + '" aria-pressed="' + active + '">' +
        '<span class="rank-row__num">' + String(index + 1).padStart(2, '0') + '</span>' +
        '<span class="rank-row__name">' + escapeHTML(rank.name) + '</span>' +
        '<span class="rank-row__desc">' + escapeHTML(rank.desc || 'Custom rank.') + '</span>' +
        '<span class="rank-row__tag">' + escapeHTML(rankRowTag(rank)) + '</span></button>';
    }).join('');
    renderRank(current);
  }

  function renderRank(name) {
    const list = state.ranks.length ? state.ranks : rankFallbackList();
    const key = list.some((rank) => rank.name === name) ? name : ((list[0] && list[0].name) || 'Member');
    const data = rankMeta(key);
    $$('[data-app-rank]').forEach((button) => {
      const active = button.dataset.appRank === key;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    const mark = $('[data-rank-mark]');
    if (mark) mark.textContent = data.mark;
    const nameEl = $('[data-rank-name]');
    if (nameEl) nameEl.textContent = key;
    const desc = $('[data-rank-desc]');
    if (desc) desc.textContent = data.desc;
    const holders = $('[data-rank-holders]');
    if (holders) holders.textContent = data.holders;
    const current = state.profile ? state.profile.rank : 'Guest';
    const yours = $('[data-rank-yours]');
    if (yours) yours.textContent = current;
    const note = $('[data-rank-note]');
    if (note) note.textContent = state.profile && key === current ? 'This is your rank.' : 'Cosmetic preview. Ranks are set by the owner.';
  }

  function initRanks() {
    $('.ranks-list')?.addEventListener('click', (event) => {
      const button = event.target instanceof Element ? event.target.closest('[data-app-rank]') : null;
      if (button) renderRank(button.dataset.appRank);
    });
  }

  /* ---------- Settings ---------- */
  function initSettings() {
    $('[data-settings-save]')?.addEventListener('click', async () => {
      if (!state.profile) return;
      if (state.profile.guest) { leaveToAuth('Sign in to save a profile.'); return; }
      const nameInput = $('[data-settings-name-input]');
      const emailInput = $('[data-settings-email-input]');
      const button = $('[data-settings-save]');
      const name = (nameInput?.value || '').replace(/\s+/g, ' ').trim();
      const email = (emailInput?.value || '').trim();
      if (name.length < 2) { toast('Use at least 2 characters for your display name.'); nameInput?.focus(); return; }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Enter a valid email, or leave it empty.'); emailInput?.focus(); return; }
      if (button) button.disabled = true;
      try {
        const payload = await api('/api/me', { method: 'PATCH', body: { name: name.slice(0, 24), email: email.slice(0, 80) } });
        applyServerState(payload.state || { me: payload.profile });
        renderUserUI();
        setChannel(state.chatChannel, true);
        syncPeoplePanel();
        toast('Profile saved.');
      } catch (error) {
        if (error.status === 401) return leaveToAuth('Session ended. Sign in again.');
        toast(error.message || 'Could not save the profile.');
      } finally {
        if (button) button.disabled = false;
      }
    });

    const passwordForm = $('[data-password-form]');
    passwordForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!state.profile) return;
      if (state.profile.guest) { toast('Guests cannot change a password.'); return; }
      const currentInput = $('[data-password-current]', passwordForm);
      const newInput = $('[data-password-new]', passwordForm);
      const confirmInput = $('[data-password-confirm]', passwordForm);
      const submit = $('[data-password-submit]', passwordForm);
      const currentPassword = currentInput?.value || '';
      const newPassword = newInput?.value || '';
      const confirmPassword = confirmInput?.value || '';
      if (!currentPassword) { toast('Enter your current password.'); currentInput?.focus(); return; }
      if (newPassword.length < 8) { toast('Use at least 8 characters for the new password.'); newInput?.focus(); return; }
      if (newPassword !== confirmPassword) { toast('The new passwords do not match.'); confirmInput?.focus(); return; }
      if (newPassword === currentPassword) { toast('Choose a new password that is different from the current one.'); newInput?.focus(); return; }
      if (submit) submit.disabled = true;
      try {
        const result = await api('/api/me/password', { method: 'POST', body: { currentPassword, newPassword } });
        if (result.token) setStoredToken(result.token);
        passwordForm.reset();
        toast(result.message || 'Password changed.');
      } catch (error) {
        if (error.status === 401) return leaveToAuth('Session ended. Sign in again.');
        toast(error.message || 'Could not change the password.');
        if (error.status === 403) currentInput?.focus();
        else newInput?.focus();
      } finally {
        if (submit) submit.disabled = false;
      }
    });

    $('[data-export-data]')?.addEventListener('click', async () => {
      if (!state.profile) return;
      try {
        const payload = await api('/api/me/export');
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'silicon-my-data.json';
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Exported silicon-my-data.json.');
      } catch (error) {
        toast(error.message || 'Export failed.');
      }
    });

    const clearButton = $('[data-clear-data]');
    clearButton?.addEventListener('click', async () => {
      if (!state.profile) return;
      if (!state.clearArmed) {
        state.clearArmed = true;
        clearButton.textContent = 'Tap again to clear';
        window.clearTimeout(state.clearTimer);
        state.clearTimer = window.setTimeout(() => {
          if (!state.clearArmed) return;
          state.clearArmed = false;
          clearButton.textContent = 'Clear local data';
        }, 3200);
        return;
      }
      window.clearTimeout(state.clearTimer);
      state.clearArmed = false;
      clearButton.textContent = 'Clear local data';
      try { await api('/api/auth/logout', { method: 'POST' }); } catch (error) { /* ignore */ }
      leaveToAuth('Local data cleared. Signed out.');
    });

    const deleteButton = $('[data-delete-account]');
    let deleteArmed = false;
    let deleteTimer = 0;
    const resetDeleteButton = () => {
      deleteArmed = false;
      window.clearTimeout(deleteTimer);
      if (deleteButton) { deleteButton.textContent = 'Delete account'; deleteButton.disabled = false; }
    };
    deleteButton?.addEventListener('click', async () => {
      if (!state.profile || state.profile.guest) return;
      if (!deleteArmed) {
        deleteArmed = true;
        deleteButton.textContent = 'Tap again to delete';
        window.clearTimeout(deleteTimer);
        deleteTimer = window.setTimeout(resetDeleteButton, 4200);
        return;
      }
      window.clearTimeout(deleteTimer);
      deleteButton.disabled = true;
      try {
        await api('/api/me', { method: 'DELETE' });
        resetDeleteButton();
        leaveToAuth('Account deleted.');
      } catch (error) {
        resetDeleteButton();
        if (error.status === 401) return leaveToAuth('Session ended. Sign in again.');
        toast(error.message || 'Could not delete the account.');
      }
    });
  }

  /* ---------- Support ---------- */
  function formatWhen(iso) {
    try { return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)); }
    catch (error) { return ''; }
  }

  function renderSupportUI() {
    const profile = state.profile;
    if (!profile) return;
    const guest = Boolean(profile.guest);
    const form = $('[data-support-form]');
    const guestNote = $('[data-support-guest-note]');
    if (guestNote) guestNote.hidden = !guest;
    $$('[data-support-subject], [data-support-topic], [data-support-message], [data-support-submit]').forEach((node) => {
      node.disabled = guest || state.supportBusy;
    });
    if (form) form.classList.toggle('is-disabled', guest || state.supportBusy);
    const box = $('[data-support-tickets]');
    const tickets = (state.myTickets || []).slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const count = $('[data-support-count]');
    if (count) count.textContent = guest ? 'Sign in' : tickets.length + (tickets.length === 1 ? ' ticket' : ' tickets');
    if (!box) return;
    if (guest) {
      box.innerHTML = '<p class="support-empty">Sign in to open a ticket and see your tickets.</p>';
      return;
    }
    if (!tickets.length) {
      box.innerHTML = '<p class="support-empty">No tickets yet. Open one when you need a hand.</p>';
      return;
    }
    box.innerHTML = tickets.map((ticket) => {
      const resolved = ticket.status === 'resolved';
      const label = resolved ? 'Resolved' : ticket.status === 'waiting' ? 'Waiting' : 'Open';
      return '<article class="support-ticket' + (resolved ? ' is-resolved' : '') + '">' +
        '<div class="support-ticket__head"><span class="tiny-pill' + (resolved ? '' : ' tiny-pill--ai') + '">' + escapeHTML(label) + '</span><span class="admin-log__time">' + escapeHTML(formatWhen(ticket.createdAt)) + '</span></div>' +
        '<strong>' + escapeHTML(ticket.subject) + '</strong>' +
        '<small>' + escapeHTML(ticket.topic || 'other') + '</small>' +
        '<p>' + escapeHTML(ticket.body || '') + '</p>' +
      '</article>';
    }).join('');
  }

  function initSupport() {
    const form = $('[data-support-form]');
    if (!form) return;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!state.profile || state.supportBusy) return;
      if (state.profile.guest) { toast('Sign in to open a support ticket.'); return; }
      const subjectInput = $('[data-support-subject]', form);
      const topicInput = $('[data-support-topic]', form);
      const messageInput = $('[data-support-message]', form);
      const subject = (subjectInput?.value || '').replace(/\s+/g, ' ').trim();
      const topic = topicInput?.value || 'other';
      const message = (messageInput?.value || '').trim();
      if (subject.length < 3) { toast('Use at least 3 characters for the subject.'); subjectInput?.focus(); return; }
      if (message.length < 10) { toast('Write at least 10 characters about the problem.'); messageInput?.focus(); return; }
      state.supportBusy = true;
      renderSupportUI();
      try {
        const result = await api('/api/support/tickets', { method: 'POST', body: { subject, topic, message } });
        if (result.state) applyServerState(result.state);
        form.reset();
        renderUserUI();
        toast(result.message || 'Support ticket opened.');
      } catch (error) {
        if (error.status === 401) return leaveToAuth('Session ended. Sign in again.');
        toast(error.message || 'Could not open the ticket.');
      } finally {
        state.supportBusy = false;
        renderSupportUI();
      }
    });
  }

  /* ---------- Admin ---------- */
  const ADMIN_TABS = ['modmenu', 'members', 'ranks', 'moderation', 'ai', 'support'];
  const BUILTIN_RANK_TAGS = { Founder: 'Owner', Host: 'Host', Moderator: 'Moderator', Member: 'Open', Guest: 'Visitor' };

  function adminTemplate() {
    return `
      <header class="admin-head">
        <div>
          <p class="eyebrow">Private</p>
          <h1 class="page-title page-title--xl">Control room.</h1>
          <p class="admin-sub">Signed in as <strong data-admin-signedin>Alfie</strong>. Actions save to the server and write to the audit log.</p>
        </div>
        <div class="admin-head__right">
          <span class="tiny-pill" data-admin-role>Owner</span>
          <button class="pill pill--ghost pill--xxs" type="button" data-admin-refresh><svg class="icon" aria-hidden="true"><use href="#i-reload"></use></svg> Refresh</button>
        </div>
      </header>
      <div class="admin-tabs" role="tablist" aria-label="Manage sections">
        <button class="admin-tab is-active" type="button" role="tab" id="admin-tab-modmenu" aria-selected="true" aria-controls="admin-panel-modmenu" data-admin-tab="modmenu">Mod menu</button>
        <button class="admin-tab" type="button" role="tab" id="admin-tab-members" aria-selected="false" aria-controls="admin-panel-members" data-admin-tab="members" tabindex="-1">Members</button>
        <button class="admin-tab" type="button" role="tab" id="admin-tab-ranks" aria-selected="false" aria-controls="admin-panel-ranks" data-admin-tab="ranks" tabindex="-1">Ranks</button>
        <button class="admin-tab" type="button" role="tab" id="admin-tab-moderation" aria-selected="false" aria-controls="admin-panel-moderation" data-admin-tab="moderation" tabindex="-1">Moderation</button>
        <button class="admin-tab" type="button" role="tab" id="admin-tab-ai" aria-selected="false" aria-controls="admin-panel-ai" data-admin-tab="ai" tabindex="-1">AI accounts</button>
        <button class="admin-tab" type="button" role="tab" id="admin-tab-support" aria-selected="false" aria-controls="admin-panel-support" data-admin-tab="support" tabindex="-1">Support</button>
      </div>
      <div class="admin-panels">
        <section class="admin-panel is-active" id="admin-panel-modmenu" role="tabpanel" aria-labelledby="admin-tab-modmenu" data-admin-panel="modmenu">
          <div class="admin-stats" data-admin-stats></div>
          <div class="admin-columns">
            <section class="admin-card">
              <div class="admin-card__head"><h3>Mod menu</h3><span class="tiny-pill">Live controls</span></div>
              <div class="mod-menu" data-admin-modmenu></div>
            </section>
            <div class="admin-stack">
              <section class="admin-card">
                <div class="admin-card__head"><h3>Recent activity</h3><button class="pill pill--ghost pill--xxs" type="button" data-admin-goto="moderation">View all</button></div>
                <ol class="admin-log" data-admin-recent></ol>
              </section>
              <section class="admin-card">
                <div class="admin-card__head"><h3>At a glance</h3><span class="tiny-pill">Server</span></div>
                <dl class="admin-facts" data-admin-facts></dl>
              </section>
            </div>
          </div>
        </section>

        <section class="admin-panel" id="admin-panel-members" role="tabpanel" aria-labelledby="admin-tab-members" data-admin-panel="members">
          <div class="admin-card">
            <div class="admin-card__head admin-card__head--stack">
              <div><h3>Members</h3><p>Change ranks, apply timeouts, or remove accounts. The owner stays protected.</p></div>
              <span class="tiny-pill" data-admin-member-count>0 accounts</span>
            </div>
            <label class="admin-search">
              <svg class="icon" aria-hidden="true"><use href="#i-search"></use></svg>
              <input type="text" placeholder="Search name, username, or rank" aria-label="Search members" autocomplete="off" data-admin-member-search>
            </label>
            <div class="admin-members" data-admin-members></div>
            <p class="admin-empty" data-admin-members-empty hidden>No members match that search.</p>
          </div>
        </section>

        <section class="admin-panel" id="admin-panel-ranks" role="tabpanel" aria-labelledby="admin-tab-ranks" data-admin-panel="ranks">
          <div class="admin-card">
            <div class="admin-card__head admin-card__head--stack">
              <div><h3>Ranks</h3><p>Built-in ranks and custom labels. Ranks show beside names and never change login permissions.</p></div>
              <button class="pill pill--ghost pill--xxs" type="button" data-rank-new><svg class="icon" aria-hidden="true"><use href="#i-plus"></use></svg> New rank</button>
            </div>
            <form class="admin-inline-form admin-rank-form" data-rank-form hidden>
              <input type="hidden" data-rank-edit-id>
              <div class="admin-form-row">
                <label class="field field--compact"><span class="field__label" data-rank-form-title>New rank</span><input type="text" maxlength="24" placeholder="Rank name" autocomplete="off" data-admin-rank-name></label>
                <label class="field field--compact field--grow"><span class="field__label">Description</span><input type="text" maxlength="140" placeholder="Short description" autocomplete="off" data-admin-rank-desc></label>
                <label class="field field--compact field--prio"><span class="field__label">Priority</span><input type="number" min="-1000" max="1000" step="1" value="10" data-rank-priority></label>
              </div>
              <div class="admin-form-actions">
                <button class="pill pill--light pill--xxs" type="submit" data-rank-submit>Save rank</button>
                <button class="pill pill--ghost pill--xxs" type="button" data-rank-cancel>Cancel</button>
              </div>
            </form>
            <div class="admin-rank-list" data-admin-ranks></div>
          </div>
        </section>

        <section class="admin-panel" id="admin-panel-moderation" role="tabpanel" aria-labelledby="admin-tab-moderation" data-admin-panel="moderation">
          <div class="admin-columns admin-columns--even">
            <section class="admin-card">
              <div class="admin-card__head admin-card__head--stack">
                <div><h3>Reports</h3><p>Reports from chat. Remove the message, dismiss, or time out the author.</p></div>
                <span class="tiny-pill" data-admin-report-count>0 open</span>
              </div>
              <div class="mod-reports" data-admin-reports></div>
            </section>
            <section class="admin-card">
              <div class="admin-card__head admin-card__head--stack">
                <div><h3>Moderation log</h3><p>Every staff and AI action is saved here with a reason.</p></div>
                <span class="tiny-pill">Append-only</span>
              </div>
              <ol class="admin-log admin-log--wide" data-admin-modlog></ol>
            </section>
          </div>
        </section>

        <section class="admin-panel" id="admin-panel-ai" role="tabpanel" aria-labelledby="admin-tab-ai" data-admin-panel="ai">
          <div class="admin-columns admin-columns--ai">
            <section class="admin-card">
              <div class="admin-card__head admin-card__head--stack">
                <div><h3>API keys</h3><p>Add the key your AI uses. Keys are encrypted with the server’s SILICON_SECRET environment variable, not a secret in this data file. Only the last 4 characters show again.</p></div>
                <span class="tiny-pill" data-key-count>0 keys</span>
              </div>
              <form class="admin-form" data-key-form autocomplete="off">
                <div class="admin-form-row">
                  <label class="field field--compact"><span class="field__label">Label</span><input type="text" maxlength="40" placeholder="e.g. Mod bot" data-key-label required></label>
                  <label class="field field--compact"><span class="field__label">Provider</span><select data-key-provider><option>OpenAI</option><option>Anthropic</option><option>Google Gemini</option><option>xAI</option><option>Mistral</option><option>Custom</option></select></label>
                </div>
                <label class="field field--compact"><span class="field__label">API key</span><input type="password" maxlength="300" placeholder="Paste the AI provider API key" data-key-secret autocomplete="off" required></label>
                <div class="admin-form-actions"><button class="pill pill--light pill--xxs" type="submit">Add key</button></div>
              </form>
              <div class="ai-keys" data-key-list></div>
              <p class="admin-note">Silicon AI chat uses the active Google Gemini key. The encryption secret comes from the <code>SILICON_SECRET</code> environment variable. AI agents call <code>/api/ai/messages</code> and <code>/api/ai/moderate</code> with <code>Authorization: Bearer &lt;key&gt;</code>.</p>
            </section>
            <section class="admin-card">
              <div class="admin-card__head admin-card__head--stack">
                <div><h3>AI moderators</h3><p>Bot accounts run by an API key. They cannot log in. Customise the name, handle, bio, colour, rank, and AI tag.</p></div>
                <span class="tiny-pill" data-ai-count>0 active</span>
              </div>
              <p class="admin-empty" data-ai-key-empty hidden>Add an API key above before you create an AI moderator.</p>
              <form class="admin-form" data-admin-ai-form autocomplete="off">
                <input type="hidden" data-ai-edit-id>
                <p class="admin-sub admin-sub--form" data-ai-form-title>New AI moderator</p>
                <div class="admin-form-row">
                  <label class="field field--compact"><span class="field__label">Display name</span><input type="text" maxlength="24" placeholder="e.g. Warden" data-ai-name required></label>
                  <label class="field field--compact"><span class="field__label">Handle <span>optional</span></span><input type="text" maxlength="24" placeholder="auto: ai-warden" data-ai-handle></label>
                </div>
                <div class="admin-form-row">
                  <label class="field field--compact"><span class="field__label">Controlled by key</span><select data-ai-key-select></select></label>
                  <label class="field field--compact"><span class="field__label">Rank</span><select data-ai-rank-select></select></label>
                </div>
                <fieldset class="ai-swatches" data-ai-colors>
                  <legend class="field__label">Avatar colour</legend>
                  <label><input type="radio" name="aiColor" value="sage" checked><span style="--sw:#6f9f73">Sage</span></label>
                  <label><input type="radio" name="aiColor" value="amber"><span style="--sw:#d3924a">Amber</span></label>
                  <label><input type="radio" name="aiColor" value="oxblood"><span style="--sw:#9a382e">Oxblood</span></label>
                  <label><input type="radio" name="aiColor" value="violet"><span style="--sw:#7c6bb0">Violet</span></label>
                  <label><input type="radio" name="aiColor" value="slate"><span style="--sw:#65788a">Slate</span></label>
                  <label><input type="radio" name="aiColor" value="rose"><span style="--sw:#b86a7c">Rose</span></label>
                </fieldset>
                <label class="field field--compact"><span class="field__label">Bio <span>optional</span></span><input type="text" maxlength="160" placeholder="Short profile line" data-ai-bio></label>
                <label class="ai-check"><input type="checkbox" data-ai-show-tag checked><span>Show the AI tag beside this account’s name</span></label>
                <div class="admin-form-actions">
                  <button class="pill pill--light pill--xxs" type="submit" data-ai-submit>Create AI moderator</button>
                  <button class="pill pill--ghost pill--xxs" type="button" data-ai-cancel hidden>Cancel edit</button>
                </div>
              </form>
              <div class="ai-accounts" data-ai-list></div>
              <details class="admin-help">
                <summary>Connect an AI agent with its key</summary>
                <p>Send <code>POST /api/ai/messages</code> with <code>Authorization: Bearer &lt;key&gt;</code> and JSON <code>{"account":"ai-handle","channel":"lobby","text":"Hello"}</code>. For moderation, send <code>POST /api/ai/moderate</code> with <code>{"account":"ai-handle","action":"delete_message","messageId":"…"}</code>, <code>{"action":"timeout","userId":"…","minutes":10}</code>, or <code>{"action":"resolve_report","reportId":"…"}</code>.</p>
              </details>
            </section>
          </div>
        </section>

        <section class="admin-panel" id="admin-panel-support" role="tabpanel" aria-labelledby="admin-tab-support" data-admin-panel="support">
          <div class="admin-card">
            <div class="admin-card__head admin-card__head--stack">
              <div><h3>Support</h3><p>Open tickets from the Help queue. Staff can see the topic, never passwords.</p></div>
              <span class="tiny-pill" data-admin-ticket-count>0 open</span>
            </div>
            <div class="admin-tickets" data-admin-tickets></div>
            <p class="admin-note">Tickets are saved on the server. Resolve a ticket when the issue is handled.</p>
          </div>
        </section>
      </div>`;
  }

  function aiAccountUsers() {
    return state.members.filter((user) => user.kind === 'ai');
  }

  function findClientUser(id) {
    return state.members.find((user) => user.id === id) || null;
  }

  function findClientMessage(id) {
    const lists = state.chatMessages || {};
    for (const key of Object.keys(lists)) {
      const found = (lists[key] || []).find((message) => message.id === id);
      if (found) return found;
    }
    return null;
  }

  function formatDay(iso) {
    try { return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso)); }
    catch (error) { return ''; }
  }

  function selectAdminTab(name) {
    const tabs = $$('[data-admin-tab]');
    if (!tabs.length) return;
    const key = ADMIN_TABS.includes(name) && tabs.some((tab) => tab.dataset.adminTab === name) ? name : 'modmenu';
    state.adminTab = key;
    tabs.forEach((tab) => {
      const active = tab.dataset.adminTab === key;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    $$('[data-admin-panel]').forEach((panel) => panel.classList.toggle('is-active', panel.dataset.adminPanel === key));
    const activeTab = tabs.find((tab) => tab.dataset.adminTab === key);
    const strip = activeTab ? activeTab.closest('.admin-tabs') : null;
    if (strip && activeTab) {
      const stripRect = strip.getBoundingClientRect();
      const tabRect = activeTab.getBoundingClientRect();
      if (tabRect.width && stripRect.width) {
        if (tabRect.left < stripRect.left) strip.scrollLeft -= stripRect.left - tabRect.left + 10;
        else if (tabRect.right > stripRect.right) strip.scrollLeft += tabRect.right - stripRect.right + 10;
      }
    }
    syncRailActive();
  }

  function applyMemberFilter(query) {
    const needle = String(query || '').trim().toLowerCase();
    let visible = 0;
    $$('[data-member-search]').forEach((row) => {
      const haystack = ((row.dataset.memberSearch || '') + ' ' + (row.textContent || '')).toLowerCase();
      const match = !needle || haystack.includes(needle);
      row.hidden = !match;
      if (match) visible += 1;
    });
    const empty = $('[data-admin-members-empty]');
    if (empty) empty.hidden = visible > 0;
  }

  function adminRankOptions(selected, user) {
    const ranks = (state.ranks.length ? state.ranks.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0)) : rankFallbackList())
      .filter((rank) => String(rank.name).toLowerCase() !== 'founder' || (user && user.role === 'owner'));
    return ranks.map((rank) => '<option value="' + escapeHTML(rank.name) + '"' + (rank.name === selected ? ' selected' : '') + '>' + escapeHTML(rank.name) + '</option>').join('');
  }

  function renderAdminStats() {
    const box = $('[data-admin-stats]');
    if (!box) return;
    const stats = state.stats || {};
    const items = [
      ['Members', stats.members == null ? 0 : stats.members, 'human accounts'],
      ['AI moderators', stats.aiModerators == null ? 0 : stats.aiModerators, 'run by API keys'],
      ['Messages', stats.messages == null ? 0 : stats.messages, 'saved in chat'],
      ['Open reports', stats.openReports == null ? 0 : stats.openReports, stats.timeouts ? stats.timeouts + ' timed out' : 'no timeouts']
    ];
    box.innerHTML = items.map((item) => '<div><span>' + item[0] + '</span><strong>' + item[1] + '</strong><small>' + item[2] + '</small></div>').join('');
  }

  function renderModMenu() {
    const box = $('[data-admin-modmenu]');
    if (!box) return;
    const keys = Object.keys(state.channels);
    if (!keys.length) { box.innerHTML = '<p class="admin-empty">Waiting for channel data.</p>'; return; }
    if (!keys.includes(state.adminModChannel)) state.adminModChannel = keys[0];
    const key = state.adminModChannel;
    const meta = state.channels[key] || {};
    const slow = Number(meta.slowSeconds) || 0;
    const slowOptions = [[0, 'Off'], [5, '5 seconds'], [10, '10 seconds'], [30, '30 seconds'], [60, '60 seconds']]
      .map((item) => '<option value="' + item[0] + '"' + (slow === item[0] ? ' selected' : '') + '>' + item[1] + '</option>').join('');
    const aiOn = !state.settings || state.settings.aiModeration !== false;
    const owner = isOwner();
    box.innerHTML = `
      <div class="admin-form-row">
        <label class="field field--compact"><span class="field__label">Channel</span><select data-mod-channel>${keys.map((item) => '<option value="' + escapeHTML(item) + '"' + (item === key ? ' selected' : '') + '>#' + escapeHTML(state.channels[item].title || item) + '</option>').join('')}</select></label>
        <label class="field field--compact"><span class="field__label">Slow mode</span><select data-mod-slow>${slowOptions}</select></label>
      </div>
      <div class="admin-form-actions mod-menu__actions">
        <button class="pill ${meta.locked ? 'pill--light' : 'pill--ghost'} pill--xxs" type="button" data-mod-lock>${meta.locked ? 'Unlock channel' : 'Lock channel'}</button>
        <button class="pill pill--light pill--xxs" type="button" data-mod-apply-slow>Apply slow mode</button>
        <span class="mod-status">#${escapeHTML(key)} · ${meta.locked ? 'Locked' : 'Open'} · ${slow ? 'Slow mode ' + slow + 's' : 'Slow mode off'}</span>
      </div>
      <label class="ai-check mod-ai-filter"><input type="checkbox" data-mod-ai-filter ${aiOn ? 'checked' : ''}${owner ? '' : ' disabled'}><span>AI moderation and message filter · ${aiOn ? 'On' : 'Off'} (default on). AI moderators always ignore the owner.${owner ? '' : ' Owner only.'}</span></label>
      <form class="admin-inline-form" data-admin-announce-form>
        <label class="field field--compact field--grow"><span class="field__label">Announcement</span><input type="text" maxlength="300" placeholder="Post a colored notice on Home and in #lobby" autocomplete="off" data-admin-announce-input></label>
        <button class="pill pill--light pill--xxs" type="submit">Post notice</button>
      </form>
      <p class="admin-note">Announcements get a random color and show on Home and in #lobby. The owner is never filtered or timed out.</p>`;
  }

  function renderAdminRecent() {
    const box = $('[data-admin-recent]');
    if (!box) return;
    const logs = state.logs.slice(0, 4);
    box.innerHTML = logs.length ? logs.map((log) => '<li><span class="admin-log__time">' + escapeHTML(log.time || '') + '</span><strong>' + escapeHTML(log.actor || 'System') + '</strong><span class="admin-log__text">' + escapeHTML(log.text || '') + '</span></li>').join('') : '<li><span class="admin-log__time">—</span><strong>System</strong><span class="admin-log__text">No activity yet.</span></li>';
  }

  function renderAdminFacts() {
    const box = $('[data-admin-facts]');
    if (!box) return;
    const stats = state.stats || {};
    const channels = state.channels || {};
    const locked = Object.keys(channels).filter((key) => channels[key].locked).map((key) => '#' + key);
    const slow = Object.keys(channels).filter((key) => channels[key].slowSeconds > 0).map((key) => '#' + key + ' (' + channels[key].slowSeconds + 's)');
    const facts = [
      ['Open reports', String(stats.openReports == null ? 0 : stats.openReports)],
      ['Locked channels', locked.length ? locked.join(', ') : 'None'],
      ['Slow mode', slow.length ? slow.join(', ') : 'Off'],
      ['AI moderators', (stats.aiModerators == null ? 0 : stats.aiModerators) + ' active'],
      ['AI moderation', state.settings && state.settings.aiModeration === false ? 'Off' : 'On'],
      ['API keys', (stats.activeKeys == null ? 0 : stats.activeKeys) + ' active'],
      ['Timed out', String(stats.timeouts == null ? 0 : stats.timeouts) + ' account(s)']
    ];
    box.innerHTML = facts.map((fact) => '<div><dt>' + fact[0] + '</dt><dd>' + escapeHTML(fact[1]) + '</dd></div>').join('');
  }

  function renderAdminMembers() {
    const list = $('[data-admin-members]');
    if (!list) return;
    const people = state.members.filter((user) => user.kind !== 'ai');
    const order = { owner: 0, host: 1, member: 2 };
    people.sort((a, b) => (order[a.role] == null ? 9 : order[a.role]) - (order[b.role] == null ? 9 : order[b.role]) || String(a.name).localeCompare(String(b.name)));
    const me = state.profile;
    list.innerHTML = people.map((user) => {
      const protectedUser = user.role === 'owner';
      const blocked = protectedUser || (me && me.role === 'host' && user.role === 'host');
      const timedOut = user.timeoutUntil && new Date(user.timeoutUntil).getTime() > Date.now();
      let until = '';
      if (timedOut) { try { until = new Date(user.timeoutUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }); } catch (error) { until = 'later'; } }
      const roleLabel = ROLE_LABEL[user.role] || 'Member';
      const badges = [
        timedOut ? '<span class="tiny-pill tiny-pill--warn">Timed out until ' + escapeHTML(until) + '</span>' : '',
        protectedUser ? '<span class="tiny-pill">Protected</span>' : '',
        me && user.id === me.id ? '<span class="tiny-pill">You</span>' : ''
      ].join('');
      const timeoutOptions = '<option value="">Timeout…</option><option value="10">10 minutes</option><option value="60">1 hour</option><option value="1440">1 day</option>' + (timedOut ? '<option value="0">Remove timeout</option>' : '');
      const disabled = blocked ? ' disabled' : '';
      const searchText = [user.name, user.username, user.rank, roleLabel].join(' ').toLowerCase();
      return '<div class="admin-member" data-member-search="' + escapeHTML(searchText) + '">' +
        '<span class="avatar ' + (user.role === 'owner' ? 'avatar--self' : 'avatar--dim') + '" aria-hidden="true">' + escapeHTML(initials(user.name)) + '</span>' +
        '<span class="admin-member__info"><strong>' + escapeHTML(user.name) + '</strong><small>@' + escapeHTML(user.username) + ' · ' + escapeHTML(user.rank) + ' · ' + escapeHTML(roleLabel) + (user.email ? ' · ' + escapeHTML(user.email) : '') + '</small></span>' +
        '<span class="admin-member__badges">' + badges + '</span>' +
        '<span class="admin-member__actions">' +
          '<select class="mini-select" aria-label="Set rank for ' + escapeHTML(user.name) + '" data-member-rank="' + escapeHTML(user.id) + '"' + disabled + '>' + adminRankOptions(user.rank, user) + '</select>' +
          '<select class="mini-select" aria-label="Timeout ' + escapeHTML(user.name) + '" data-member-timeout="' + escapeHTML(user.id) + '"' + disabled + '>' + timeoutOptions + '</select>' +
          '<button class="pill pill--ghost pill--xxs admin-danger" type="button" data-member-remove="' + escapeHTML(user.id) + '"' + disabled + '>Remove</button>' +
        '</span>' +
      '</div>';
    }).join('');
    const count = $('[data-admin-member-count]');
    if (count) count.textContent = people.length + (people.length === 1 ? ' account' : ' accounts');
    applyMemberFilter($('[data-admin-member-search]')?.value || '');
  }

  function renderAdminRanks() {
    const list = $('[data-admin-ranks]');
    if (!list) return;
    const ranks = state.ranks.length ? state.ranks.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0)) : rankFallbackList();
    list.innerHTML = ranks.map((rank) => {
      const holders = state.members.filter((user) => user.rank === rank.name).length;
      const tag = rank.builtin ? '<span class="tiny-pill">Built-in</span>' : '<span class="tiny-pill tiny-pill--ai">Custom</span>';
      const actions = rank.builtin
        ? '<span class="tiny-pill">Core</span>'
        : '<button class="pill pill--ghost pill--xxs" type="button" data-rank-edit="' + escapeHTML(rank.id) + '">Edit</button><button class="pill pill--ghost pill--xxs admin-danger" type="button" data-rank-delete="' + escapeHTML(rank.id) + '">Delete</button>';
      return '<div class="admin-rank-row"><span class="admin-rank-row__sq" aria-hidden="true"></span>' +
        '<span class="admin-rank-row__info"><strong>' + escapeHTML(rank.name) + '</strong><small>priority ' + (Number(rank.priority) || 0) + ' · ' + holders + ' holder' + (holders === 1 ? '' : 's') + ' · ' + escapeHTML(rank.desc || 'Custom rank.') + '</small></span>' +
        tag + '<span class="admin-rank-row__actions">' + actions + '</span></div>';
    }).join('');
  }

  function renderModeration() {
    const reportsBox = $('[data-admin-reports]');
    const logBox = $('[data-admin-modlog]');
    const reports = state.reports || [];
    const openCount = reports.filter((report) => report.status === 'open').length;
    const reportCount = $('[data-admin-report-count]');
    if (reportCount) reportCount.textContent = openCount + ' open';
    if (reportsBox) {
      if (!reports.length) {
        reportsBox.innerHTML = '<p class="admin-empty">No reports yet. Members can report a message from chat.</p>';
      } else {
        reportsBox.innerHTML = reports.map((report) => {
          const message = findClientMessage(report.messageId);
          const isOpen = report.status === 'open';
          const statusLabel = report.status.charAt(0).toUpperCase() + report.status.slice(1);
          const excerpt = !message ? 'Message is no longer in the recent chat window.' : message.deleted ? 'Message already removed.' : message.text;
          const author = message ? message.name : 'Unknown';
          const authorUser = message ? findClientUser(message.authorId) : null;
          const canModerateAuthor = authorUser && authorUser.kind !== 'ai' && authorUser.role !== 'owner' && !(state.profile && state.profile.role === 'host' && authorUser.role === 'host');
          let actions = '';
          if (isOpen) {
            actions += '<button class="pill pill--light pill--xxs" type="button" data-report-action="resolve" data-report-id="' + escapeHTML(report.id) + '">Resolve</button>';
            actions += '<button class="pill pill--ghost pill--xxs" type="button" data-report-action="dismiss" data-report-id="' + escapeHTML(report.id) + '">Dismiss</button>';
            if (message && !message.deleted) actions += '<button class="pill pill--ghost pill--xxs admin-danger" type="button" data-report-action="delete-message" data-message-id="' + escapeHTML(message.id) + '">Delete message</button>';
            if (message && canModerateAuthor) actions += '<button class="pill pill--ghost pill--xxs" type="button" data-report-action="timeout" data-message-author="' + escapeHTML(authorUser.id) + '">Timeout 10m</button>';
          } else {
            actions = '<span class="mod-report__done">' + escapeHTML(report.resolution || statusLabel) + (report.resolvedBy ? ' by ' + escapeHTML(report.resolvedBy) : '') + '</span>';
          }
          return '<div class="mod-report' + (isOpen ? '' : ' is-closed') + '">' +
            '<div class="mod-report__top"><span class="tiny-pill' + (isOpen ? '' : ' tiny-pill--ai') + '">' + escapeHTML(statusLabel) + '</span><span class="admin-log__time">' + escapeHTML(report.channel ? '#' + report.channel : '') + (report.reason ? ' · ' + escapeHTML(report.reason) : '') + '</span></div>' +
            '<p class="mod-report__text">“' + escapeHTML(excerpt) + '”</p>' +
            '<p class="mod-report__meta">By ' + escapeHTML(author) + ' · reported by ' + escapeHTML(report.reporterName || 'Member') + '</p>' +
            '<div class="mod-report__actions">' + actions + '</div>' +
          '</div>';
        }).join('');
      }
    }
    if (logBox) {
      const logs = state.logs || [];
      logBox.innerHTML = logs.length ? logs.map((log) => '<li><span class="admin-log__time">' + escapeHTML(log.time || '') + '</span><strong>' + escapeHTML(log.actor || 'System') + '</strong><span class="admin-log__text">' + escapeHTML(log.text || '') + '</span><span class="tiny-pill">' + escapeHTML(log.tag || 'Admin') + '</span></li>').join('')
        : '<li><span class="admin-log__time">—</span><strong>System</strong><span class="admin-log__text">No moderation activity yet.</span><span class="tiny-pill">Empty</span></li>';
    }
  }

  function syncAiSelects() {
    const activeKeys = state.keys.filter((key) => key.active);
    const keySelect = $('[data-ai-key-select]');
    const rankSelect = $('[data-ai-rank-select]');
    if (keySelect) {
      const preferredKey = keySelect.value;
      keySelect.innerHTML = activeKeys.length ? activeKeys.map((key) => '<option value="' + escapeHTML(key.id) + '">' + escapeHTML(key.label) + ' · ' + escapeHTML(key.provider) + '</option>').join('') : '<option value="">No active key</option>';
      if (activeKeys.some((key) => key.id === preferredKey)) keySelect.value = preferredKey;
      keySelect.disabled = activeKeys.length === 0;
    }
    if (rankSelect) {
      const ranks = state.ranks.length ? state.ranks.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0)) : rankFallbackList();
      const editingAi = state.adminAiEditId ? findClientUser(state.adminAiEditId) : null;
      const preferredRank = editingAi ? editingAi.rank : rankSelect.value;
      rankSelect.innerHTML = ranks.map((rank) => '<option value="' + escapeHTML(rank.name) + '">' + escapeHTML(rank.name) + '</option>').join('');
      if (ranks.some((rank) => rank.name === preferredRank)) rankSelect.value = preferredRank;
      else if (ranks.some((rank) => rank.name === 'Moderator')) rankSelect.value = 'Moderator';
      else if (ranks.some((rank) => rank.name === 'Member')) rankSelect.value = 'Member';
    }
  }

  function fillAiForm(ai) {
    const form = $('[data-admin-ai-form]');
    if (!form || !ai) return;
    const idInput = $('[data-ai-edit-id]', form);
    if (idInput) idInput.value = ai.id;
    const nameInput = $('[data-ai-name]', form);
    if (nameInput) nameInput.value = ai.name || '';
    const handleInput = $('[data-ai-handle]', form);
    if (handleInput) handleInput.value = ai.username || '';
    const keySelect = $('[data-ai-key-select]', form);
    if (keySelect && [...keySelect.options].some((option) => option.value === ai.keyId)) keySelect.value = ai.keyId;
    const rankSelect = $('[data-ai-rank-select]', form);
    if (rankSelect && [...rankSelect.options].some((option) => option.value === ai.rank)) rankSelect.value = ai.rank;
    const bioInput = $('[data-ai-bio]', form);
    if (bioInput) bioInput.value = ai.bio || '';
    $$('input[name="aiColor"]', form).forEach((input) => { input.checked = input.value === (ai.avatarColor || 'sage'); });
    const tagInput = $('[data-ai-show-tag]', form);
    if (tagInput) tagInput.checked = Boolean(ai.showAiTag);
    const title = $('[data-ai-form-title]', form);
    if (title) title.textContent = 'Edit AI moderator';
    const submit = $('[data-ai-submit]', form);
    if (submit) submit.textContent = 'Save changes';
    const cancel = $('[data-ai-cancel]', form);
    if (cancel) cancel.hidden = false;
  }

  function resetAiForm() {
    state.adminAiEditId = null;
    const form = $('[data-admin-ai-form]');
    if (!form) return;
    form.reset();
    const idInput = $('[data-ai-edit-id]', form);
    if (idInput) idInput.value = '';
    const title = $('[data-ai-form-title]', form);
    if (title) title.textContent = 'New AI moderator';
    const submit = $('[data-ai-submit]', form);
    if (submit) submit.textContent = 'Create AI moderator';
    const cancel = $('[data-ai-cancel]', form);
    if (cancel) cancel.hidden = true;
    const rankSelect = $('[data-ai-rank-select]', form);
    if (rankSelect) {
      if ([...rankSelect.options].some((option) => option.value === 'Moderator')) rankSelect.value = 'Moderator';
      else if ([...rankSelect.options].some((option) => option.value === 'Member')) rankSelect.value = 'Member';
    }
  }

  function renderAdminAi() {
    const activeKeys = state.keys.filter((key) => key.active);
    const form = $('[data-admin-ai-form]');
    const empty = $('[data-ai-key-empty]');
    if (empty) empty.hidden = activeKeys.length > 0;
    if (form) form.hidden = activeKeys.length === 0;
    syncAiSelects();
    if (state.adminAiEditId) {
      const ai = findClientUser(state.adminAiEditId);
      if (ai && ai.isAi) fillAiForm(ai);
      else resetAiForm();
    }
    const keyList = $('[data-key-list]');
    if (keyList) {
      keyList.innerHTML = state.keys.length ? state.keys.map((key) => '<div class="ai-key-row">' +
        '<span class="ai-key-row__icon" aria-hidden="true"><svg class="icon"><use href="#i-lock"></use></svg></span>' +
        '<span class="ai-key-row__info"><strong>' + escapeHTML(key.label) + '</strong><small>' + escapeHTML(key.provider) + ' · ' + escapeHTML(key.masked) + ' · ' + key.accountCount + ' AI account' + (key.accountCount === 1 ? '' : 's') + ' · added ' + escapeHTML(formatDay(key.createdAt)) + (key.chatActive ? ' · used by Silicon AI chat' : '') + '</small></span>' +
        '<span class="tiny-pill">' + (key.active ? 'Active' : 'Revoked') + '</span>' +
        '<button class="pill pill--ghost pill--xxs admin-danger" type="button" data-key-remove="' + escapeHTML(key.id) + '"' + (key.accountCount > 0 ? ' disabled title="Remove or reassign its AI accounts first"' : '') + '>Remove</button></div>').join('')
        : '<p class="admin-empty">No API keys yet. Add one above to connect an AI.</p>';
    }
    const keyCount = $('[data-key-count]');
    if (keyCount) keyCount.textContent = state.keys.length + (state.keys.length === 1 ? ' key' : ' keys');
    const ais = aiAccountUsers();
    const aiCount = $('[data-ai-count]');
    if (aiCount) aiCount.textContent = ais.length + ' active';
    const aiList = $('[data-ai-list]');
    if (aiList) {
      aiList.innerHTML = ais.length ? ais.map((ai) => {
        const key = state.keys.find((item) => item.id === ai.keyId);
        const tags = '<span class="tiny-pill">' + escapeHTML(ai.rank) + '</span>' + (ai.showAiTag ? '<span class="tiny-pill tiny-pill--ai">AI</span>' : '');
        return '<div class="ai-account">' +
          '<span class="avatar avatar--dim"' + avatarStyle(ai) + ' aria-hidden="true">' + escapeHTML(initials(ai.name)) + '</span>' +
          '<div class="ai-account__body">' +
            '<div class="ai-account__head"><strong>' + escapeHTML(ai.name) + '</strong><span class="ai-account__tags">' + tags + '</span></div>' +
            '<small class="ai-account__meta">@' + escapeHTML(ai.username) + ' · key: ' + escapeHTML(key ? key.label : 'missing key') + '</small>' +
            (ai.bio ? '<p class="ai-account__bio">' + escapeHTML(ai.bio) + '</p>' : '') +
            '<div class="ai-account__actions"><button class="pill pill--ghost pill--xxs" type="button" data-ai-edit="' + escapeHTML(ai.id) + '">Edit</button><button class="pill pill--ghost pill--xxs admin-danger" type="button" data-ai-delete="' + escapeHTML(ai.id) + '">Delete</button></div>' +
          '</div></div>';
      }).join('') : '<p class="admin-empty">No AI moderators yet. Add a key, then create one above.</p>';
    }
  }

  function renderAdminSupport() {
    const box = $('[data-admin-tickets]');
    if (!box) return;
    const tickets = state.tickets.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const open = tickets.filter((ticket) => ticket.status !== 'resolved').length;
    const count = $('[data-admin-ticket-count]');
    if (count) count.textContent = open + ' open';
    box.innerHTML = tickets.length ? tickets.map((ticket) => {
      const resolved = ticket.status === 'resolved';
      const label = resolved ? 'Resolved' : ticket.status === 'waiting' ? 'Waiting' : 'Open';
      let when = '';
      try { when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ticket.createdAt)); } catch (error) { when = ''; }
      return '<div class="admin-ticket' + (resolved ? ' is-resolved' : '') + '">' +
        '<span class="admin-ticket__main"><span class="tiny-pill">' + label + '</span><strong>' + escapeHTML(ticket.subject) + '</strong><small>@' + escapeHTML(ticket.fromUsername || 'member') + ' · ' + escapeHTML(ticket.topic || 'help') + ' · ' + escapeHTML(when) + '</small>' + (ticket.body ? '<p class="admin-ticket__body">' + escapeHTML(ticket.body) + '</p>' : '') + '</span>' +
        '<button class="pill pill--ghost pill--xxs" type="button" data-ticket-toggle="' + escapeHTML(ticket.id) + '" data-ticket-status="' + (resolved ? 'open' : 'resolved') + '">' + (resolved ? 'Reopen' : 'Resolve') + '</button></div>';
    }).join('') : '<p class="admin-empty">No support tickets.</p>';
  }

  function renderAdmin() {
    const adminView = $('[data-view="admin"]');
    if (!adminView) return;
    const reportBadge = $('[data-rail-reports]');
    if (!isStaff()) {
      if (reportBadge) reportBadge.hidden = true;
      return;
    }
    if (!adminView.querySelector('[data-admin-tabs]') && !adminView.querySelector('.admin-tabs')) return;
    selectAdminTab(state.adminTab);
    renderAdminStats();
    renderModMenu();
    renderAdminRecent();
    renderAdminFacts();
    renderAdminMembers();
    renderAdminRanks();
    renderModeration();
    renderAdminAi();
    renderAdminSupport();
    if (reportBadge) {
      const openReports = state.stats && state.stats.openReports ? state.stats.openReports : 0;
      reportBadge.hidden = openReports === 0;
      reportBadge.textContent = String(openReports);
    }
  }

  function resetAdminUI() {
    state.adminTab = 'modmenu';
    state.adminModChannel = 'lobby';
    state.adminAiEditId = null;
    state.adminRankEditId = null;
    const search = $('[data-admin-member-search]');
    if (search) search.value = '';
    const rankForm = $('[data-rank-form]');
    if (rankForm) { rankForm.reset(); rankForm.hidden = true; }
    resetAiForm();
    $$('[data-admin-tabs], .admin-tabs').forEach((node) => node.classList.remove('is-hidden'));
    selectAdminTab('modmenu');
    renderAdmin();
  }

  function armConfirm(button, label) {
    if (button.dataset.armed === '1') return true;
    button.dataset.armed = '1';
    const original = button.textContent;
    button.textContent = label || 'Confirm?';
    window.setTimeout(() => {
      if (button.isConnected && button.dataset.armed === '1') {
        button.dataset.armed = '';
        button.textContent = original;
      }
    }, 3200);
    return false;
  }

  async function runAdminAction(request, okText) {
    try {
      const result = await request();
      if (result && result.state) {
        applyServerState(result.state);
        renderUserUI();
        makeChannelMessages();
        setChannel(state.chatChannel, true);
        syncPeoplePanel();
        renderAdmin();
      }
      if (okText) toast(typeof okText === 'function' ? okText(result) : okText);
      return result || true;
    } catch (error) {
      if (error.status === 401) { leaveToAuth('Session ended. Sign in again.'); return false; }
      toast(error.message || 'Action failed.');
      renderAdmin();
      return false;
    }
  }

  function openRankForm(id) {
    const form = $('[data-rank-form]');
    if (!form) return;
    const rank = id ? state.ranks.find((item) => item.id === id) : null;
    state.adminRankEditId = rank ? rank.id : null;
    const idInput = $('[data-rank-edit-id]', form);
    if (idInput) idInput.value = rank ? rank.id : '';
    const nameInput = $('[data-admin-rank-name]', form);
    if (nameInput) nameInput.value = rank ? rank.name : '';
    const descInput = $('[data-admin-rank-desc]', form);
    if (descInput) descInput.value = rank ? (rank.desc || '') : '';
    const priorityInput = $('[data-rank-priority]', form);
    if (priorityInput) priorityInput.value = rank ? String(rank.priority == null ? 10 : rank.priority) : '10';
    const title = $('[data-rank-form-title]', form);
    if (title) title.textContent = rank ? 'Edit rank' : 'New rank';
    const submit = $('[data-rank-submit]', form);
    if (submit) submit.textContent = rank ? 'Save changes' : 'Create rank';
    form.hidden = false;
    if (nameInput) nameInput.focus({ preventScroll: true });
    form.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  }

  function closeRankForm() {
    state.adminRankEditId = null;
    const form = $('[data-rank-form]');
    if (!form) return;
    form.hidden = true;
    form.reset();
    const idInput = $('[data-rank-edit-id]', form);
    if (idInput) idInput.value = '';
    const priorityInput = $('[data-rank-priority]', form);
    if (priorityInput) priorityInput.value = '10';
  }

  function initAdmin() {
    const adminView = $('[data-view="admin"]');
    if (!adminView) return;
    adminView.innerHTML = adminTemplate();
    const tabs = $$('[data-admin-tab]', adminView);
    tabs.forEach((tab) => tab.addEventListener('click', () => selectAdminTab(tab.dataset.adminTab)));
    tabs.forEach((tab, index) => tab.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      let next = index;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else next = tabs.length - 1;
      tabs[next].focus();
      selectAdminTab(tabs[next].dataset.adminTab);
    }));

    adminView.addEventListener('click', async (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const goto = target.closest('[data-admin-goto]');
      if (goto) { selectAdminTab(goto.dataset.adminGoto); return; }
      if (target.closest('[data-admin-refresh]')) { await refreshState(false); return; }

      const lockButton = target.closest('[data-mod-lock]');
      if (lockButton) {
        const meta = state.channels[state.adminModChannel] || {};
        await runAdminAction(() => api('/api/admin/channels/' + encodeURIComponent(state.adminModChannel), { method: 'PATCH', body: { locked: !meta.locked } }), meta.locked ? 'Channel unlocked.' : 'Channel locked.');
        return;
      }
      const slowButton = target.closest('[data-mod-apply-slow]');
      if (slowButton) {
        const select = $('[data-mod-slow]', adminView);
        const seconds = Number(select ? select.value : 0) || 0;
        await runAdminAction(() => api('/api/admin/channels/' + encodeURIComponent(state.adminModChannel), { method: 'PATCH', body: { slowSeconds: seconds } }), seconds ? 'Slow mode set to ' + seconds + 's.' : 'Slow mode turned off.');
        return;
      }
      const reportButton = target.closest('[data-report-action]');
      if (reportButton) {
        const action = reportButton.dataset.reportAction;
        if (action === 'resolve' || action === 'dismiss') {
          await runAdminAction(() => api('/api/admin/reports/' + encodeURIComponent(reportButton.dataset.reportId), { method: 'PATCH', body: { status: action === 'resolve' ? 'resolved' : 'dismissed' } }), action === 'resolve' ? 'Report resolved.' : 'Report dismissed.');
        } else if (action === 'delete-message') {
          await runAdminAction(() => api('/api/admin/messages/' + encodeURIComponent(reportButton.dataset.messageId), { method: 'DELETE' }), 'Message removed.');
        } else if (action === 'timeout') {
          await runAdminAction(() => api('/api/admin/users/' + encodeURIComponent(reportButton.dataset.messageAuthor) + '/timeout', { method: 'PATCH', body: { minutes: 10 } }), 'Author timed out for 10 minutes.');
        }
        return;
      }
      const removeMember = target.closest('[data-member-remove]');
      if (removeMember) {
        if (!armConfirm(removeMember)) return;
        await runAdminAction(() => api('/api/admin/users/' + encodeURIComponent(removeMember.dataset.memberRemove), { method: 'DELETE' }), 'Member removed.');
        return;
      }
      const rankNew = target.closest('[data-rank-new]');
      if (rankNew) { openRankForm(null); return; }
      const rankEdit = target.closest('[data-rank-edit]');
      if (rankEdit) { openRankForm(rankEdit.dataset.rankEdit); return; }
      const rankCancel = target.closest('[data-rank-cancel]');
      if (rankCancel) { closeRankForm(); return; }
      const rankDelete = target.closest('[data-rank-delete]');
      if (rankDelete) {
        if (!armConfirm(rankDelete)) return;
        const ok = await runAdminAction(() => api('/api/admin/ranks/' + encodeURIComponent(rankDelete.dataset.rankDelete), { method: 'DELETE' }), 'Custom rank deleted.');
        if (ok) closeRankForm();
        return;
      }
      const keyRemove = target.closest('[data-key-remove]');
      if (keyRemove) {
        if (keyRemove.disabled || !armConfirm(keyRemove)) return;
        await runAdminAction(() => api('/api/admin/keys/' + encodeURIComponent(keyRemove.dataset.keyRemove), { method: 'DELETE' }), 'API key removed.');
        return;
      }
      const aiEdit = target.closest('[data-ai-edit]');
      if (aiEdit) {
        state.adminAiEditId = aiEdit.dataset.aiEdit;
        renderAdminAi();
        const form = $('[data-admin-ai-form]');
        form?.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
        $('[data-ai-name]')?.focus({ preventScroll: true });
        return;
      }
      const aiCancel = target.closest('[data-ai-cancel]');
      if (aiCancel) { resetAiForm(); renderAdminAi(); return; }
      const aiDelete = target.closest('[data-ai-delete]');
      if (aiDelete) {
        if (!armConfirm(aiDelete)) return;
        const ok = await runAdminAction(() => api('/api/admin/ai-accounts/' + encodeURIComponent(aiDelete.dataset.aiDelete), { method: 'DELETE' }), 'AI moderator deleted.');
        if (ok && state.adminAiEditId === aiDelete.dataset.aiDelete) { resetAiForm(); renderAdminAi(); }
        return;
      }
      const ticketToggle = target.closest('[data-ticket-toggle]');
      if (ticketToggle) {
        const status = ticketToggle.dataset.ticketStatus;
        await runAdminAction(() => api('/api/admin/tickets/' + encodeURIComponent(ticketToggle.dataset.ticketToggle), { method: 'PATCH', body: { status } }), status === 'resolved' ? 'Ticket resolved.' : 'Ticket reopened.');
        return;
      }
    });

    adminView.addEventListener('change', async (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const modChannel = target.closest('[data-mod-channel]');
      if (modChannel) { state.adminModChannel = modChannel.value; renderModMenu(); return; }
      const aiFilter = target.closest('[data-mod-ai-filter]');
      if (aiFilter) {
        await runAdminAction(() => api('/api/admin/settings', { method: 'PATCH', body: { aiModeration: aiFilter.checked } }), aiFilter.checked ? 'AI moderation turned on.' : 'AI moderation turned off.');
        return;
      }
      const memberRank = target.closest('[data-member-rank]');
      if (memberRank) {
        await runAdminAction(() => api('/api/admin/users/' + encodeURIComponent(memberRank.dataset.memberRank) + '/rank', { method: 'PATCH', body: { rank: memberRank.value } }), 'Rank updated to ' + memberRank.value + '.');
        return;
      }
      const memberTimeout = target.closest('[data-member-timeout]');
      if (memberTimeout && memberTimeout.value !== '') {
        const minutes = Number(memberTimeout.value);
        await runAdminAction(() => api('/api/admin/users/' + encodeURIComponent(memberTimeout.dataset.memberTimeout) + '/timeout', { method: 'PATCH', body: { minutes } }), minutes === 0 ? 'Timeout removed.' : 'Timeout applied.');
      }
    });

    adminView.addEventListener('input', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const search = target ? target.closest('[data-admin-member-search]') : null;
      if (search) applyMemberFilter(search.value);
    });

    adminView.addEventListener('submit', async (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      if (form.matches('[data-admin-announce-form]')) {
        event.preventDefault();
        const input = $('[data-admin-announce-input]', form);
        const text = (input?.value || '').trim();
        if (text.length < 2) { toast('Write an announcement first.'); input?.focus(); return; }
        const ok = await runAdminAction(() => api('/api/admin/announce', { method: 'POST', body: { channel: 'lobby', text } }), 'Announcement posted with a random color.');
        if (ok && input) input.value = '';
        return;
      }
      if (form.matches('[data-rank-form]')) {
        event.preventDefault();
        const id = $('[data-rank-edit-id]', form)?.value || '';
        const name = ($('[data-admin-rank-name]', form)?.value || '').trim();
        const desc = ($('[data-admin-rank-desc]', form)?.value || '').trim();
        const priority = Number($('[data-rank-priority]', form)?.value || 10);
        if (name.length < 2) { toast('Use at least 2 characters for the rank name.'); return; }
        const ok = await runAdminAction(() => id
          ? api('/api/admin/ranks/' + encodeURIComponent(id), { method: 'PATCH', body: { name, desc, priority } })
          : api('/api/admin/ranks', { method: 'POST', body: { name, desc, priority } }), id ? 'Rank updated.' : 'Custom rank created.');
        if (ok) closeRankForm();
        return;
      }
      if (form.matches('[data-key-form]')) {
        event.preventDefault();
        const label = ($('[data-key-label]', form)?.value || '').trim();
        const provider = $('[data-key-provider]', form)?.value || 'Custom';
        const secret = ($('[data-key-secret]', form)?.value || '').trim();
        if (label.length < 2) { toast('Use at least 2 characters for the key label.'); return; }
        if (secret.length < 8) { toast('Enter an API key with at least 8 characters.'); return; }
        const ok = await runAdminAction(() => api('/api/admin/keys', { method: 'POST', body: { label, provider, key: secret } }), (result) => result.message || 'API key added.');
        if (ok) form.reset();
        return;
      }
      if (form.matches('[data-admin-ai-form]')) {
        event.preventDefault();
        const editId = $('[data-ai-edit-id]', form)?.value || '';
        const name = ($('[data-ai-name]', form)?.value || '').trim();
        const handle = ($('[data-ai-handle]', form)?.value || '').trim();
        const keyId = $('[data-ai-key-select]', form)?.value || '';
        const rank = $('[data-ai-rank-select]', form)?.value || 'Member';
        const bio = ($('[data-ai-bio]', form)?.value || '').trim();
        const colorInput = form.querySelector('input[name="aiColor"]:checked');
        const avatarColor = colorInput ? colorInput.value : 'sage';
        const showAiTag = Boolean($('[data-ai-show-tag]', form)?.checked);
        if (name.length < 2) { toast('Use at least 2 characters for the AI name.'); return; }
        if (!keyId) { toast('Add an API key first.'); return; }
        const body = { name, rank, bio, avatarColor, showAiTag, keyId };
        if (handle) body.username = handle;
        const ok = await runAdminAction(() => editId
          ? api('/api/admin/ai-accounts/' + encodeURIComponent(editId), { method: 'PATCH', body })
          : api('/api/admin/ai-accounts', { method: 'POST', body }), editId ? 'AI moderator updated.' : 'AI moderator created.');
        if (ok) { resetAiForm(); renderAdminAi(); }
        return;
      }
    });

    selectAdminTab(state.adminTab);
  }

  /* ---------- Announcements ---------- */
  function renderAnnouncements() {
    const box = $('[data-app-announcements]');
    if (!box) return;
    const list = Array.isArray(state.announcements) ? state.announcements.slice(0, 3) : [];
    if (!list.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = '<div class="announce__head"><p class="eyebrow">Announcements</p><span class="announce__count">' + escapeHTML(list.length === 1 ? 'Latest notice' : 'Latest ' + list.length + ' notices') + '</span></div>' +
      '<div class="announce__list">' + list.map((item) => {
        const color = AVATAR_COLORS[item.color] || colorHex({ avatarColor: item.color, id: item.id, name: item.authorName }) || '#f97316';
        return '<article class="announce-card" style="--announce:' + color + '">' +
          '<span class="announce-card__dot" aria-hidden="true"></span>' +
          '<div class="announce-card__body"><p>' + escapeHTML(item.text || '') + '</p><small>' + escapeHTML(item.authorName || 'Owner') + ' · ' + escapeHTML(formatWhen(item.createdAt)) + '</small></div>' +
        '</article>';
      }).join('') + '</div>';
  }

  /* ---------- Games ---------- */
  const GAME_PLAYS_KEY = 'silicon.game.plays.v1';
  const GAME_CACHE = new Map();
  let gameModalId = '';
  let gameLoadToken = 0;

  function loadGamePlays() {
    try {
      const raw = window.localStorage.getItem(GAME_PLAYS_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) { return {}; }
  }

  function saveGamePlays(plays) {
    try { window.localStorage.setItem(GAME_PLAYS_KEY, JSON.stringify(plays)); } catch (error) { /* storage may be blocked */ }
  }

  function gameCatalog() {
    const data = window.SILICON_GAMES;
    return data && Array.isArray(data.games) ? data : null;
  }

  function gameById(id) {
    const catalog = gameCatalog();
    return catalog ? catalog.games.find((game) => game.id === id) || null : null;
  }

  function gameListFromIds(catalog, ids) {
    const map = new Map(catalog.games.map((game) => [game.id, game]));
    return (ids || []).map((id) => map.get(id)).filter(Boolean);
  }

  function topPlayedGames(catalog, plays) {
    return catalog.games.slice().sort((a, b) => {
      const left = Number(b.plays || 0) + Number(plays[b.id] || 0) * 5000;
      const right = Number(a.plays || 0) + Number(plays[a.id] || 0) * 5000;
      return left - right;
    });
  }

  function gameCardHTML(game) {
    const initial = String(game.title || '?').trim().charAt(0).toUpperCase() || '?';
    return '<button class="game-card" type="button" data-game-play="' + escapeHTML(game.id) + '" title="Play ' + escapeHTML(game.title) + '">' +
      '<span class="game-card__tile" style="--gc:' + escapeHTML(game.color || '#f97316') + '"><span class="game-card__initial" aria-hidden="true">' + escapeHTML(initial) + '</span></span>' +
      '<span class="game-card__name">' + escapeHTML(game.title) + '</span>' +
    '</button>';
  }

  function renderGames() {
    const sectionsBox = $('[data-games-sections]');
    const chipsBox = $('[data-games-chips]');
    if (!sectionsBox) return;
    const catalog = gameCatalog();
    if (!catalog) {
      sectionsBox.innerHTML = '<p class="games-empty">Games are loading. Refresh the page if they do not show.</p>';
      return;
    }
    const total = catalog.games.length;
    const plays = loadGamePlays();
    const labels = ['All', 'Top played', 'Most played', 'Popular'].concat(catalog.categories || []);
    if (!labels.includes(state.gamesFilter)) state.gamesFilter = 'All';
    const topAll = topPlayedGames(catalog, plays);
    const mostAll = gameListFromIds(catalog, catalog.sections && catalog.sections.most);
    const popularAll = gameListFromIds(catalog, catalog.sections && catalog.sections.popular);
    const byCategory = (name) => catalog.games.filter((game) => game.category === name).sort((a, b) => Number(b.plays || 0) - Number(a.plays || 0));

    if (chipsBox) {
      const countFor = (label) => {
        if (label === 'All') return total;
        if (label === 'Top played') return Math.min(24, topAll.length);
        if (label === 'Most played') return mostAll.length;
        if (label === 'Popular') return popularAll.length;
        return catalog.games.filter((game) => game.category === label).length;
      };
      chipsBox.innerHTML = labels.map((label) => '<button class="games-chip' + (label === state.gamesFilter ? ' is-active' : '') + '" type="button" data-games-filter="' + escapeHTML(label) + '" aria-pressed="' + String(label === state.gamesFilter) + '">' + escapeHTML(label) + ' <span>' + countFor(label) + '</span></button>').join('');
    }

    const query = String(state.gamesSearch || '').trim().toLowerCase();
    let sections = [];
    if (query) {
      const compactQuery = query.replace(/\s+/g, '');
      const matches = catalog.games.filter((game) => {
        const haystack = (game.title + ' ' + game.category + ' ' + game.id).toLowerCase();
        return haystack.includes(query) || haystack.replace(/\s+/g, '').includes(compactQuery);
      }).sort((a, b) => Number(b.plays || 0) - Number(a.plays || 0));
      sections = [{ title: 'Results for “' + state.gamesSearch.trim() + '”', games: matches, grid: true }];
    } else if (state.gamesFilter === 'Top played') {
      sections = [{ title: 'Top played', games: topAll.slice(0, 24) }];
    } else if (state.gamesFilter === 'Most played') {
      sections = [{ title: 'Most played', games: mostAll }];
    } else if (state.gamesFilter === 'Popular') {
      sections = [{ title: 'Popular now', games: popularAll }];
    } else if (state.gamesFilter !== 'All') {
      sections = [{ title: state.gamesFilter, games: byCategory(state.gamesFilter) }];
    } else {
      sections = [
        { title: 'Top played', games: topAll.slice(0, 24) },
        { title: 'Most played', games: mostAll },
        { title: 'Popular now', games: popularAll },
        ...(catalog.categories || []).map((category) => ({ title: category, games: byCategory(category) }))
      ];
    }

    const visibleCount = query ? sections.reduce((sum, section) => sum + section.games.length, 0) : total;
    $$('[data-games-count]').forEach((node) => { node.textContent = query ? visibleCount + (visibleCount === 1 ? ' game found' : ' games found') : total + ' games'; });
    $$('[data-games-count-top]').forEach((node) => { node.textContent = total + ' games'; });
    $$('[data-games-total]').forEach((node) => { node.textContent = String(total); });

    const html = sections.map((section) => {
      if (!section.games.length) return '';
      const inner = section.grid
        ? '<div class="games-grid">' + section.games.map(gameCardHTML).join('') + '</div>'
        : '<div class="games-row__track" data-games-track>' + section.games.map(gameCardHTML).join('') + '</div>';
      return '<section class="games-row" aria-label="' + escapeHTML(section.title) + '">' +
        '<div class="games-row__head"><h2>' + escapeHTML(section.title) + '</h2><span>' + section.games.length + '</span></div>' +
        inner + '</section>';
    }).join('');
    sectionsBox.innerHTML = html || '<p class="games-empty">No games match that search. Try another name.</p>';
  }

  async function openGame(id, options) {
    const game = gameById(id);
    const modal = $('[data-game-modal]');
    const frame = $('[data-game-frame]');
    const loading = $('[data-game-loading]');
    if (!game || !modal || !frame || !loading) return;
    if (!options || options.count !== false) {
      const plays = loadGamePlays();
      plays[id] = Number(plays[id] || 0) + 1;
      saveGamePlays(plays);
    }
    gameModalId = id;
    const token = (gameLoadToken += 1);
    $$('[data-game-title]').forEach((node) => { node.textContent = game.title; });
    $$('[data-game-category]').forEach((node) => { node.textContent = game.category || 'Game'; });
    modal.hidden = false;
    document.body.classList.add('is-game-open');
    loading.hidden = false;
    loading.classList.remove('is-error');
    loading.textContent = 'Loading ' + game.title + '…';
    if (game.external || game.proxyPath) {
      const rawTarget = game.proxyPath || game.sourceUrl || '';
      const target = /^https?:/i.test(rawTarget) ? rawTarget : (API_BASE || '') + rawTarget;
      if (token !== gameLoadToken || modal.hidden || !target) return;
      frame.onload = () => { if (token === gameLoadToken) loading.hidden = true; };
      frame.removeAttribute('srcdoc');
      frame.src = target + (options && options.reload ? (target.includes('?') ? '&' : '?') + 't=' + Date.now() : '');
      return;
    }
    let html = GAME_CACHE.get(game.id);
    if (!html) {
      const url = (API_BASE || '') + '/Offline-HTML-Games-Pack-master/offline/' + encodeURIComponent(game.file);
      try {
        const response = await fetch(url, { headers: API_BASE ? { 'ngrok-skip-browser-warning': 'true' } : {} });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        html = await response.text();
      } catch (error) {
        if (token === gameLoadToken) {
          loading.classList.add('is-error');
          loading.textContent = 'Could not load this game. Check that the laptop server is online, then try again.';
        }
        return;
      }
      GAME_CACHE.set(game.id, html);
    }
    if (token !== gameLoadToken || modal.hidden) return;
    frame.onload = () => { if (token === gameLoadToken) loading.hidden = true; };
    frame.removeAttribute('src');
    frame.srcdoc = html;
  }

  function closeGame() {
    const modal = $('[data-game-modal]');
    if (!modal || modal.hidden) return;
    gameLoadToken += 1;
    gameModalId = '';
    modal.hidden = true;
    document.body.classList.remove('is-game-open');
    const frame = $('[data-game-frame]');
    if (frame) {
      frame.onload = null;
      frame.removeAttribute('src');
      frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#08090a}</style></head><body></body></html>';
    }
    renderGames();
  }

  function initGames() {
    const search = $('[data-games-search]');
    search?.addEventListener('input', () => { state.gamesSearch = search.value || ''; renderGames(); });
    $('[data-games-chips]')?.addEventListener('click', (event) => {
      const button = event.target instanceof Element ? event.target.closest('[data-games-filter]') : null;
      if (!button) return;
      state.gamesFilter = button.dataset.gamesFilter || 'All';
      renderGames();
    });
    $('[data-games-sections]')?.addEventListener('click', (event) => {
      const button = event.target instanceof Element ? event.target.closest('[data-game-play]') : null;
      if (button) openGame(button.dataset.gamePlay);
    });
    const modal = $('[data-game-modal]');
    modal?.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-game-close]')) { closeGame(); return; }
      if (target.closest('[data-game-reload]') && gameModalId) {
        const current = gameById(gameModalId);
        if (current && (current.external || current.proxyPath)) openGame(gameModalId, { count: false, reload: true });
        else { GAME_CACHE.delete(gameModalId); openGame(gameModalId, { count: false }); }
        return;
      }
      if (target.closest('[data-game-fullscreen]')) {
        const stage = $('.game-modal__stage', modal);
        if (stage && typeof stage.requestFullscreen === 'function') stage.requestFullscreen().catch(() => {});
      }
    });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && modal && !modal.hidden) closeGame(); });
    renderGames();
  }

  /* ---------- Home search ---------- */
  function initHomeSearch() {
    const form = $('[data-home-search-form]');
    const input = $('[data-home-search-input]');
    if (!form || !input) return;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!state.profile) return;
      const raw = input.value.trim();
      if (!raw) { input.focus(); return; }
      const query = raw.toLowerCase();
      const routes = [
        { keys: ['chat', 'lobby', 'channel', 'message'], view: 'chat' },
        { keys: ['game', 'play', 'pack', 'arcade', 'browser'], view: 'games' },
        { keys: ['ai', 'ask', 'helper', 'assistant', 'spark'], view: 'ai' },
        { keys: ['rank', 'founder', 'host', 'guest', 'owner'], view: 'ranks' },
        { keys: ['setting', 'profile', 'account', 'export', 'data'], view: 'settings' },
        { keys: ['admin', 'staff', 'moderation', 'support', 'announce'], view: 'admin' }
      ];
      let target = null;
      for (const item of routes) {
        if (!item.keys.some((key) => query.includes(key))) continue;
        if (item.view === 'admin' && !isStaff()) continue;
        target = item.view;
        break;
      }
      input.value = '';
      if (target) {
        routeTo(target);
        if (target === 'games') {
          const gameSearch = $('[data-games-search]');
          if (gameSearch) { gameSearch.value = raw; state.gamesSearch = raw; renderGames(); }
        }
        toast('Opened ' + VIEW_TITLES[target] + '.');
        return;
      }
      toast('Nothing found. Try Chat, Games, AI, Ranks, or Support.');
    });
  }

  function initToastButtons() {
    $$('[data-toast-btn]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.disabled) return;
        toast(button.dataset.toastBtn);
      });
    });
  }

  /* ---------- Liquid media (auth stage + home banner) ---------- */
  function initLiquids() {
    const canvases = $$('canvas[data-liquid]');
    if (!canvases.length) return;
    canvases.forEach(setupLiquid);

    function setupLiquid(canvas) {
      const gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power' }) || canvas.getContext('experimental-webgl');
      if (!gl) return;

      const vertexSource = [
        'attribute vec2 a_position;',
        'void main() { gl_Position = vec4(a_position, 0.0, 1.0); }'
      ].join('\n');

      const fragmentSource = [
        'precision highp float;',
        'uniform vec2 u_res;',
        'uniform float u_time;',
        'float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
        'float noise(vec2 p) {',
        '  vec2 i = floor(p);',
        '  vec2 f = fract(p);',
        '  vec2 u = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);',
        '}',
        'float fbm(vec2 p) {',
        '  float v = 0.0;',
        '  float a = 0.5;',
        '  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);',
        '  for (int i = 0; i < 5; i++) {',
        '    v += a * noise(p);',
        '    p = m * p + vec2(2.7, 1.9);',
        '    a *= 0.5;',
        '  }',
        '  return v;',
        '}',
        'void main() {',
        '  vec2 p = (gl_FragCoord.xy - 0.5 * u_res.xy) / u_res.y;',
        '  float t = u_time * 0.07;',
        '  vec2 q = vec2(',
        '    fbm(p * 2.0 + vec2(t, -t * 0.6) + vec2(0.8, 2.4)),',
        '    fbm(p * 2.0 + vec2(-t * 0.45, t * 0.5) + vec2(5.2, 1.3))',
        '  );',
        '  vec2 r = vec2(',
        '    fbm(p * 2.4 + 2.8 * q + vec2(1.7, 9.2) + vec2(t * 0.35, 0.0)),',
        '    fbm(p * 2.4 + 2.8 * q + vec2(8.3, 2.8) + vec2(0.0, -t * 0.3))',
        '  );',
        '  float f = fbm(p * 2.2 + 3.4 * r + vec2(t * 0.55, -t * 0.35));',
        '  float swirl = fbm(vec2(q.x * 3.0 + r.y * 2.2, q.y * 3.0 - r.x * 2.2) + vec2(t * 0.4, -t * 0.3) + vec2(3.7, 6.1));',
        '  float bands = 0.5 + 0.5 * sin(r.x * 5.0 + q.y * 4.0 + f * 6.0 + t * 1.6);',
        '  float flow = smoothstep(0.10, 0.92, f * 0.55 + swirl * 0.35 + bands * 0.25 + 0.02);',
        '  vec3 cD = vec3(0.020, 0.010, 0.008);',
        '  vec3 cR = vec3(0.18, 0.018, 0.014);',
        '  vec3 cX = vec3(0.50, 0.065, 0.045);',
        '  vec3 cA = vec3(1.00, 0.67, 0.18);',
        '  vec3 cG = vec3(0.60, 0.86, 0.58);',
        '  vec3 col = mix(cD, cR, smoothstep(0.04, 0.28, flow));',
        '  col = mix(col, cX, smoothstep(0.20, 0.44, flow));',
        '  col = mix(col, cA, smoothstep(0.38, 0.62, flow));',
        '  col = mix(col, cG, smoothstep(0.66, 0.93, flow));',
        '  float hi = smoothstep(0.82, 1.0, flow * 0.78 + bands * 0.24) * 0.24;',
        '  col += vec3(0.96, 0.93, 0.82) * hi;',
        '  float vig = 1.0 - smoothstep(0.10, 1.15, length(p * vec2(0.95, 1.0)));',
        '  float vertical = smoothstep(-0.62, 0.42, p.y);',
        '  float shade = (0.48 + 0.34 * vig) * (0.60 + 0.40 * vertical);',
        '  col *= shade;',
        '  col = pow(col, vec3(1.06));',
        '  float g = hash(gl_FragCoord.xy + fract(u_time) * 13.7) - 0.5;',
        '  col += g * 0.035;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n');

      function compileShader(type, source) {
        const shader = gl.createShader(type);
        if (!shader) return null;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { gl.deleteShader(shader); return null; }
        return shader;
      }

      const vertexShader = compileShader(gl.VERTEX_SHADER, vertexSource);
      const fragmentShader = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
      if (!vertexShader || !fragmentShader) return;
      const program = gl.createProgram();
      if (!program) return;
      gl.attachShader(program, vertexShader);
      gl.attachShader(program, fragmentShader);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); return; }
      gl.useProgram(program);

      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const positionLocation = gl.getAttribLocation(program, 'a_position');
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

      const resolutionLocation = gl.getUniformLocation(program, 'u_res');
      const timeLocation = gl.getUniformLocation(program, 'u_time');
      const startTime = performance.now() - (reduceMotion.matches ? 9000 : 0);
      let rafId = 0;
      let running = false;
      let inView = false;
      let lastDraw = 0;

      function resize() {
        const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
        const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
        const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          gl.viewport(0, 0, width, height);
        }
      }

      function draw(now) {
        resize();
        gl.uniform2f(resolutionLocation, canvas.width, canvas.height);
        gl.uniform1f(timeLocation, (now - startTime) / 1000);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      function frame(now) {
        if (!running) return;
        rafId = window.requestAnimationFrame(frame);
        if (now - lastDraw < 33) return;
        lastDraw = now;
        draw(now);
      }

      function start() {
        if (running || reduceMotion.matches || !inView || document.hidden) return;
        running = true;
        lastDraw = performance.now() - 33;
        rafId = window.requestAnimationFrame(frame);
      }

      function stop() {
        running = false;
        window.cancelAnimationFrame(rafId);
      }

      draw(performance.now());
      window.requestAnimationFrame(() => canvas.classList.add('is-ready'));

      if ('IntersectionObserver' in window) {
        const observer = new IntersectionObserver((entries) => {
          entries.forEach((entry) => {
            inView = entry.isIntersecting;
            if (inView) {
              draw(performance.now());
              if (reduceMotion.matches) canvas.classList.add('is-ready');
              else start();
            } else {
              stop();
            }
          });
        }, { threshold: 0.02 });
        observer.observe(canvas);
      } else {
        inView = true;
        start();
      }

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) stop();
        else {
          if (inView) draw(performance.now());
          start();
        }
      });
      window.addEventListener('resize', () => { if (!running) draw(performance.now()); });
      if (typeof reduceMotion.addEventListener === 'function') {
        reduceMotion.addEventListener('change', () => {
          if (reduceMotion.matches) { stop(); draw(performance.now()); }
          else if (inView) start();
        });
      }
      canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        stop();
      });
    }
  }

  /* ---------- Boot ---------- */
  async function boot() {
    initAuth();
    initRouter();
    initChat();
    initAi();
    initGames();
    initRanks();
    initSettings();
    initSupport();
    initAdmin();
    initHomeSearch();
    initToastButtons();
    initLiquids();

    if (shell) shell.hidden = true;
    if (auth) auth.hidden = false;
    document.body.classList.remove('is-signed-in');
    try {
      const payload = await api('/api/me');
      if (payload && payload.profile && payload.state) enterApp(payload.profile, payload.state);
    } catch (error) {
      if (error && error.status === 401) setStoredToken('');
      /* No active session; stay on the auth page. */
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
