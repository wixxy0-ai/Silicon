(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- Toast ---------- */
  const toastEl = $('[data-toast]');
  let toastTimer = 0;
  function toast(message) {
    if (!toastEl) return;
    window.clearTimeout(toastTimer);
    toastEl.textContent = message;
    toastEl.classList.add('is-on');
    toastTimer = window.setTimeout(() => toastEl.classList.remove('is-on'), 2500);
  }

  /* ---------- Header + mobile menu ---------- */
  const header = $('[data-header]');
  const menu = $('[data-mobile-menu]');
  const menuToggle = $('[data-menu-toggle]');

  function updateHeader() {
    if (!header) return;
    const menuOpen = document.body.classList.contains('menu-open');
    header.classList.toggle('is-solid', window.scrollY > window.innerHeight - 90 && !menuOpen);
  }

  function setMenu(open) {
    if (!menu || !menuToggle) return;
    document.body.classList.toggle('menu-open', open);
    menu.classList.toggle('is-open', open);
    menu.setAttribute('aria-hidden', String(!open));
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    if (header) header.classList.toggle('is-menu-open', open);
    updateHeader();
  }

  if (menuToggle) {
    menuToggle.addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
  }
  $$('.mobile-menu__link').forEach((link) => link.addEventListener('click', () => setMenu(false)));
  $$('.site-header a[href^="#"]').forEach((link) => link.addEventListener('click', () => {
    if (document.body.classList.contains('menu-open')) setMenu(false);
  }));
  window.addEventListener('resize', () => {
    if (window.innerWidth > 900 && document.body.classList.contains('menu-open')) setMenu(false);
    updateHeader();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.body.classList.contains('menu-open')) {
      setMenu(false);
      menuToggle?.focus();
    }
  });
  window.addEventListener('scroll', updateHeader, { passive: true });
  updateHeader();

  /* ---------- Scroll reveals ---------- */
  const revealEls = $$('.reveal');
  if (revealEls.length) {
    if (!('IntersectionObserver' in window) || reduceMotion.matches) {
      revealEls.forEach((el) => el.classList.add('is-in'));
    } else {
      const revealObserver = new IntersectionObserver((entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-in');
          observer.unobserve(entry.target);
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
      revealEls.forEach((el) => revealObserver.observe(el));
    }
  }

  /* ---------- Room tabs ---------- */
  const roomTabs = $$('[data-room-tab]');
  const roomPanels = $$('[data-room-panel]');

  function activateRoom(room) {
    if (!room || !roomTabs.length) return;
    roomTabs.forEach((tab) => {
      const active = tab.dataset.roomTab === room;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    roomPanels.forEach((panel) => panel.classList.toggle('is-active', panel.dataset.roomPanel === room));
  }

  roomTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateRoom(tab.dataset.roomTab));
    tab.addEventListener('keydown', (event) => {
      let nextIndex = null;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % roomTabs.length;
      if (event.key === 'ArrowLeft') nextIndex = (index - 1 + roomTabs.length) % roomTabs.length;
      if (event.key === 'Home') nextIndex = 0;
      if (event.key === 'End') nextIndex = roomTabs.length - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      roomTabs[nextIndex].focus();
      activateRoom(roomTabs[nextIndex].dataset.roomTab);
    });
  });

  $$('[data-room-link]').forEach((control) => {
    control.addEventListener('click', () => activateRoom(control.dataset.roomLink));
  });

  $$('[data-footer-room]').forEach((link) => {
    link.addEventListener('click', () => activateRoom(link.dataset.footerRoom));
  });

  /* ---------- 01 · Browser preview ---------- */
  const browserApp = $('[data-browser-app]');
  if (browserApp) {
    const browserTabButtons = $$('[data-browser-tab]', browserApp);
    const browserPages = $$('[data-browser-page]', browserApp);
    const addressInput = $('[data-browser-address]', browserApp);
    const addressForm = $('[data-browser-form]', browserApp);
    const backButton = $('[data-browser-back]', browserApp);
    const forwardButton = $('[data-browser-forward]', browserApp);
    const reloadButton = $('[data-browser-reload]', browserApp);
    const newTabButton = $('[data-browser-newtab]', browserApp);
    const starButton = $('[data-browser-star]', browserApp);
    const downloadButton = $('[data-browser-download]', browserApp);
    const menuButton = $('[data-browser-menu]', browserApp);
    const downloadShelf = $('[data-download-shelf]', browserApp);
    const downloadClose = $('[data-download-close]', browserApp);
    const downloadOpen = $('[data-download-open]', browserApp);
    const downloadJump = $('[data-download-jump]', browserApp);
    const searchForm = $('[data-browser-search]', browserApp);
    const radioButton = $('[data-radio-toggle]', browserApp);
    const radioLabel = $('[data-radio-label]', browserApp);

    const urls = {
      start: 'silicon.page',
      notes: 'notes.silicon.page/quiet-web',
      radio: 'radio.silicon.page'
    };

    const browserHistory = ['start'];
    let historyIndex = 0;
    let currentPage = 'start';
    let loadTimer = 0;

    function runLoadBar() {
      browserApp.classList.remove('is-loading');
      void browserApp.offsetWidth;
      browserApp.classList.add('is-loading');
      window.clearTimeout(loadTimer);
      loadTimer = window.setTimeout(() => browserApp.classList.remove('is-loading'), 900);
    }

    function renderBrowser() {
      currentPage = browserHistory[historyIndex];
      browserTabButtons.forEach((button) => {
        const active = button.dataset.browserTab === currentPage;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-selected', String(active));
      });
      browserPages.forEach((page) => page.classList.toggle('is-active', page.dataset.browserPage === currentPage));
      if (addressInput) addressInput.value = urls[currentPage];
      if (backButton) backButton.disabled = historyIndex === 0;
      if (forwardButton) forwardButton.disabled = historyIndex === browserHistory.length - 1;
    }

    function goToPage(page, pushToHistory = true, withLoad = true) {
      if (!urls[page]) return;
      if (pushToHistory) {
        browserHistory.splice(historyIndex + 1);
        browserHistory.push(page);
        historyIndex = browserHistory.length - 1;
      }
      renderBrowser();
      if (withLoad) runLoadBar();
    }

    browserTabButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const page = button.dataset.browserTab;
        if (page === currentPage) {
          runLoadBar();
          return;
        }
        goToPage(page, true, true);
      });
    });

    newTabButton?.addEventListener('click', () => {
      goToPage('start', true, true);
      toast('New tab opened — Silicon Start.');
    });

    backButton?.addEventListener('click', () => {
      if (historyIndex === 0) return;
      historyIndex -= 1;
      renderBrowser();
      runLoadBar();
    });

    forwardButton?.addEventListener('click', () => {
      if (historyIndex >= browserHistory.length - 1) return;
      historyIndex += 1;
      renderBrowser();
      runLoadBar();
    });

    reloadButton?.addEventListener('click', () => {
      runLoadBar();
      toast('Preview page reloaded.');
    });

    addressForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!addressInput) return;
      const query = addressInput.value.trim().toLowerCase();
      if (!query) {
        addressInput.value = urls[currentPage];
        return;
      }
      let page = null;
      if (query.includes('radio') || query.includes('music') || query.includes('sound')) page = 'radio';
      else if (query.includes('note') || query.includes('field') || query.includes('read')) page = 'notes';
      else if (query.includes('silicon') || query.includes('start') || query.includes('home')) page = 'start';
      if (!page) {
        toast('Preview only — that address is not live.');
        addressInput.value = urls[currentPage];
        return;
      }
      goToPage(page, true, true);
    });

    $$('[data-open-page]', browserApp).forEach((button) => {
      button.addEventListener('click', () => goToPage(button.dataset.openPage, true, true));
    });

    searchForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('[data-browser-search-input]', searchForm);
      const query = (input?.value || '').trim().toLowerCase();
      const page = query.includes('radio') || query.includes('music') || query.includes('sound') ? 'radio' : 'notes';
      if (input) input.value = '';
      goToPage(page, true, true);
      toast('Preview: opened ' + (page === 'radio' ? 'Radio Silence.' : 'Field Notes.'));
    });

    starButton?.addEventListener('click', () => {
      const next = starButton.getAttribute('aria-pressed') !== 'true';
      starButton.setAttribute('aria-pressed', String(next));
      toast(next ? 'Saved to bookmarks (preview).' : 'Removed from bookmarks.');
    });

    function setShelf(open) {
      if (!downloadShelf || !downloadButton) return;
      downloadShelf.classList.toggle('is-open', open);
      downloadShelf.setAttribute('aria-hidden', String(!open));
      downloadButton.setAttribute('aria-expanded', String(open));
    }

    downloadButton?.addEventListener('click', () => {
      const isOpen = downloadShelf?.classList.contains('is-open');
      setShelf(!isOpen);
    });
    downloadClose?.addEventListener('click', () => setShelf(false));
    downloadJump?.addEventListener('click', () => {
      setShelf(true);
      toast('Download shelf open — preview file only.');
    });
    downloadOpen?.addEventListener('click', () => toast('Preview file only — downloads are not connected.'));
    menuButton?.addEventListener('click', () => toast('Browser menu — preview only.'));

    radioButton?.addEventListener('click', () => {
      const playing = radioButton.getAttribute('aria-pressed') !== 'true';
      radioButton.setAttribute('aria-pressed', String(playing));
      radioButton.classList.toggle('is-playing', playing);
      if (radioLabel) radioLabel.textContent = playing ? 'Playing · 01:24' : 'Listen now';
    });

    setShelf(false);
    renderBrowser();
  }

  /* ---------- 02 · Chat preview ---------- */
  const chatApp = $('.chat-app');
  if (chatApp) {
    const AI_CAP = 125;
    let aiLeft = AI_CAP;
    let activeChannel = 'lobby';

    const chatData = {
      lobby: {
        title: '# lobby',
        sub: 'General talk, links, and quiet hellos.',
        count: '5 in the room',
        placeholder: 'Message #lobby',
        msgs: [
          { name: 'Mara', tag: 'Host', time: '10:42', text: 'Morning. The new Lounge is open if anyone wants to test their mic.' },
          { name: 'Jules', time: '10:44', text: 'In. It sounds much clearer than the old room.' },
          { name: 'Niko', time: '10:45', text: 'I put the reading list in #introductions for the new folks.' },
          { name: 'Alfie', self: true, tag: 'Founder', invert: true, time: '10:47', text: 'Nice. The browser preview is up too — one tab, no clutter.' },
          { name: 'Sana', time: '10:49', text: 'The quiet web is real.' }
        ]
      },
      introductions: {
        title: '# introductions',
        sub: 'One hello, one thing you make, one thing you are learning.',
        count: '3 in the room',
        placeholder: 'Message #introductions',
        msgs: [
          { name: 'Niko', time: '09:10', text: 'Welcome. Share one thing you make and one thing you are learning.' },
          { name: 'Jules', time: '09:14', text: 'I make small games. Learning to draw backgrounds.' },
          { name: 'Sana', time: '09:16', text: 'I write. Learning to keep it short.' }
        ]
      },
      'off-topic': {
        title: '# off-topic',
        sub: 'Small talk, links, and things that do not fit anywhere else.',
        count: '4 in the room',
        placeholder: 'Message #off-topic',
        msgs: [
          { name: 'Jules', time: '11:02', text: 'Coffee or tea while you work?' },
          { name: 'Mara', tag: 'Host', time: '11:03', text: 'Tea. Always.' },
          { name: 'Sana', time: '11:05', text: 'Coffee, but only after the third attempt.' }
        ]
      },
      ai: {
        title: 'Silicon AI',
        sub: 'A quiet helper. 125 messages per person, unlimited for staff.',
        count: '125 left',
        placeholder: 'Ask Silicon AI…',
        msgs: [
          { name: 'Silicon AI', ai: true, avatar: 'AI', tag: 'AI', time: 'now', text: 'Hello, Alfie. Ask me about Silicon, the rooms, or how to keep things quiet. You have 125 messages left.' }
        ]
      }
    };

    const chatMessages = $('[data-chat-messages]', chatApp);
    const chatTitle = $('[data-chat-title]', chatApp);
    const chatSub = $('[data-chat-sub]', chatApp);
    const chatCount = $('[data-chat-count]', chatApp);
    const chatForm = $('[data-chat-form]', chatApp);
    const chatInput = $('[data-chat-input]', chatApp);
    const chatAttach = $('[data-chat-attach]', chatApp);
    const userSettings = $('[data-user-settings]', chatApp);
    const aiSideCount = $('[data-ai-side-count]', chatApp);
    const channelButtons = $$('.channel[data-channel]', chatApp);

    function timeNow() {
      const now = new Date();
      return String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    }

    function buildMessage(msg, index = 0) {
      const article = document.createElement('article');
      article.className = 'message' + (msg.self ? ' is-self' : '') + (msg.ai ? ' is-ai' : '');

      const avatar = document.createElement('span');
      avatar.className = 'message__avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = msg.avatar || (msg.name ? msg.name.charAt(0).toUpperCase() : '?');

      const body = document.createElement('div');
      body.className = 'message__body';

      const line = document.createElement('div');
      line.className = 'message__line';

      const name = document.createElement('span');
      name.className = 'message__name';
      name.textContent = msg.name;
      line.appendChild(name);

      if (msg.tag) {
        const tag = document.createElement('span');
        tag.className = 'tiny-pill' + (msg.invert ? ' tiny-pill--invert' : '');
        tag.textContent = msg.tag;
        line.appendChild(tag);
      }

      const time = document.createElement('span');
      time.className = 'message__time';
      time.textContent = msg.time;
      line.appendChild(time);

      const text = document.createElement('p');
      text.className = 'message__text';
      text.textContent = msg.text;

      body.append(line, text);
      article.append(avatar, body);
      article.style.setProperty('--i', String(index));
      return article;
    }

    function scrollMessagesToEnd() {
      requestAnimationFrame(() => {
        chatMessages.scrollTop = chatMessages.scrollHeight;
      });
    }

    function appendMessage(msg) {
      const item = buildMessage(msg, 0);
      item.classList.add('is-new');
      chatMessages.appendChild(item);
      scrollMessagesToEnd();
    }

    function updateAiBadge() {
      if (aiSideCount) aiSideCount.textContent = String(aiLeft);
      if (activeChannel === 'ai' && chatCount) chatCount.textContent = aiLeft > 0 ? aiLeft + ' left' : 'Limit reached';
    }

    function renderChannel(key) {
      const data = chatData[key];
      if (!data) return;
      activeChannel = key;
      if (chatTitle) chatTitle.textContent = data.title;
      if (chatSub) chatSub.textContent = data.sub;
      if (chatCount) chatCount.textContent = key === 'ai' ? (aiLeft > 0 ? aiLeft + ' left' : 'Limit reached') : data.count;
      if (chatInput) chatInput.placeholder = data.placeholder;
      channelButtons.forEach((button) => {
        const active = button.dataset.channel === key;
        button.classList.toggle('is-active', active);
        if (active) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      });
      if (chatMessages) {
        chatMessages.replaceChildren();
        data.msgs.forEach((msg, index) => chatMessages.appendChild(buildMessage(msg, index)));
        scrollMessagesToEnd();
      }
    }

    function aiReply(prompt, left) {
      if (left === 0) return 'That was your last message for this cycle. The counter resets next month. Staff accounts have no cap.';
      const text = prompt.toLowerCase();
      if (text.includes('voice') || text.includes('call')) return 'Voice rooms are built for small groups. A room can hold up to 30 people, and push-to-talk keeps things calm. Open the Voice tab to step into the Lounge preview.';
      if (text.includes('browser') || text.includes('proxy') || text.includes('web')) return 'The browser runs on Silicon servers. Look for the Remote tag beside the address bar, and keep banking or primary email out of it for now.';
      if (text.includes('rank') || text.includes('role') || text.includes('staff')) return 'Ranks are cosmetic. Staff roles are fixed and set by the owner. Switch on staff mode in the Studio tab to see how the tools stay separate.';
      if (/\b(hi|hello|hey)\b/.test(text)) return 'Hello. I am the preview helper. Ask me about voice, the browser, ranks, or staff mode. You have ' + left + ' messages left.';
      return 'A good next step is to keep the first room small: invite a few people you trust, open one channel, and add the rest when you need it.';
    }

    channelButtons.forEach((button) => {
      button.addEventListener('click', () => renderChannel(button.dataset.channel));
    });

    chatAttach?.addEventListener('click', () => toast('Attachments are not connected in this preview.'));
    userSettings?.addEventListener('click', () => toast('User settings — preview only.'));

    chatForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!chatInput) return;
      const text = chatInput.value.trim();
      if (!text) return;

      const data = chatData[activeChannel];
      if (!data) return;

      if (activeChannel === 'ai' && aiLeft <= 0) {
        toast('AI limit reached. Staff accounts have no cap.');
        return;
      }

      chatInput.value = '';

      if (activeChannel === 'ai') {
        aiLeft -= 1;
        updateAiBadge();
        const userMessage = { name: 'Alfie', self: true, tag: 'Founder', invert: true, time: timeNow(), text };
        data.msgs.push(userMessage);
        appendMessage(userMessage);

        const remaining = aiLeft;
        window.setTimeout(() => {
          const reply = {
            name: 'Silicon AI',
            ai: true,
            avatar: 'AI',
            tag: 'AI',
            time: timeNow(),
            text: aiReply(text, remaining)
          };
          data.msgs.push(reply);
          if (activeChannel === 'ai' && chatMessages) appendMessage(reply);
        }, 720);
        return;
      }

      const message = { name: 'Alfie', self: true, tag: 'Founder', invert: true, time: timeNow(), text };
      data.msgs.push(message);
      appendMessage(message);
    });

    renderChannel('lobby');
  }

  /* ---------- 03 · Voice preview ---------- */
  const voiceApp = $('.voice-app');
  if (voiceApp) {
    const voiceState = { joined: false, mic: true, deafen: true, hand: false };
    const tiles = $$('[data-voice-tile]', voiceApp);
    const selfTile = $('[data-voice-self]', voiceApp);
    const selfState = $('[data-voice-self-state]', voiceApp);
    const speakingEl = $('[data-voice-speaking]', voiceApp);
    const joinButton = $('[data-voice-join]', voiceApp);
    const voiceHint = $('[data-voice-state]', voiceApp);
    const micButton = $('[data-voice-mic]', voiceApp);
    const deafenButton = $('[data-voice-deafen]', voiceApp);
    const handButton = $('[data-voice-hand]', voiceApp);
    const micLabel = $('[data-voice-mic-label]', voiceApp);
    const deafenLabel = $('[data-voice-deafen-label]', voiceApp);
    const handLabel = $('[data-voice-hand-label]', voiceApp);

    const speakerIds = tiles.map((tile) => tile.dataset.speaker);
    const speakerNames = { mara: 'Mara', jules: 'Jules', niko: 'Niko', ivo: 'Ivo', sana: 'Sana', you: 'You' };
    let speakerIndex = Math.max(0, speakerIds.indexOf('mara'));
    let speakerTimer = 0;

    function updateSelfState(isSpeaking) {
      if (!selfState) return;
      if (isSpeaking && voiceState.joined && voiceState.mic) selfState.textContent = 'Speaking';
      else if (!voiceState.joined) selfState.textContent = 'Not joined';
      else if (!voiceState.mic) selfState.textContent = 'Muted';
      else selfState.textContent = 'Listening';
    }

    function setSpeaker(id) {
      tiles.forEach((tile) => {
        const active = tile.dataset.speaker === id;
        tile.classList.toggle('is-speaking', active);
        const stateEl = $('.voice-tile__state', tile);
        if (tile === selfTile) updateSelfState(active);
        else if (stateEl) stateEl.textContent = active ? 'Speaking' : 'Listening';
      });
      if (speakingEl) speakingEl.textContent = id === 'you' ? 'You are speaking' : (speakerNames[id] || 'Someone') + ' is speaking';
    }

    function syncVoiceControls() {
      if (micButton) {
        micButton.classList.toggle('is-active', voiceState.mic);
        micButton.setAttribute('aria-pressed', String(voiceState.mic));
      }
      if (micLabel) micLabel.textContent = voiceState.mic ? 'Mic' : 'Muted';

      if (deafenButton) {
        deafenButton.classList.toggle('is-active', voiceState.deafen);
        deafenButton.setAttribute('aria-pressed', String(voiceState.deafen));
      }
      if (deafenLabel) deafenLabel.textContent = voiceState.deafen ? 'Audio' : 'Deafened';

      if (handButton) {
        handButton.classList.toggle('is-active', voiceState.hand);
        handButton.setAttribute('aria-pressed', String(voiceState.hand));
      }
      if (handLabel) handLabel.textContent = voiceState.hand ? 'Hand up' : 'Raise hand';

      if (joinButton) {
        joinButton.textContent = voiceState.joined ? 'Leave room' : 'Join room';
        joinButton.classList.toggle('pill--light', !voiceState.joined);
        joinButton.classList.toggle('pill--ghost', voiceState.joined);
      }
      if (voiceHint) voiceHint.textContent = voiceState.joined ? 'You are in the room' : 'Listening in preview';

      if (selfTile && selfTile.classList.contains('is-speaking') && (!voiceState.joined || !voiceState.mic)) {
        setSpeaker('mara');
      } else if (selfTile) {
        updateSelfState(selfTile.classList.contains('is-speaking'));
      }
    }

    function nextSpeaker() {
      let guard = 0;
      do {
        speakerIndex = (speakerIndex + 1) % speakerIds.length;
        guard += 1;
      } while (
        speakerIds[speakerIndex] === 'you' &&
        (!voiceState.joined || !voiceState.mic) &&
        guard < speakerIds.length + 1
      );
      setSpeaker(speakerIds[speakerIndex]);
    }

    joinButton?.addEventListener('click', () => {
      voiceState.joined = !voiceState.joined;
      syncVoiceControls();
      toast(voiceState.joined ? 'You joined the Lounge (preview).' : 'You left the Lounge (preview).');
    });

    micButton?.addEventListener('click', () => {
      voiceState.mic = !voiceState.mic;
      syncVoiceControls();
      toast(voiceState.mic ? 'Microphone on (preview).' : 'Microphone muted.');
    });

    deafenButton?.addEventListener('click', () => {
      voiceState.deafen = !voiceState.deafen;
      syncVoiceControls();
      toast(voiceState.deafen ? 'Audio on (preview).' : 'Audio deafened.');
    });

    handButton?.addEventListener('click', () => {
      voiceState.hand = !voiceState.hand;
      syncVoiceControls();
      toast(voiceState.hand ? 'Hand raised (preview).' : 'Hand lowered.');
    });

    if (!reduceMotion.matches) {
      speakerTimer = window.setInterval(() => {
        if (!document.hidden) nextSpeaker();
      }, 3200);
    }
    window.addEventListener('beforeunload', () => window.clearInterval(speakerTimer));

    syncVoiceControls();
  }

  /* ---------- 04 · Studio preview ---------- */
  const studioApp = $('.studio-app');
  if (studioApp) {
    const staffToggle = $('[data-studio-toggle]', studioApp);
    const consoleIdle = $('[data-console-idle]', studioApp);
    const consolePanel = $('[data-console-panel]', studioApp);
    const studioTitle = $('[data-studio-title]', studioApp);
    const rankCards = $$('.rank-card', studioApp);
    let staffOn = false;

    if (consolePanel) consolePanel.setAttribute('aria-hidden', 'true');

    staffToggle?.addEventListener('click', () => {
      staffOn = !staffOn;
      staffToggle.setAttribute('aria-pressed', String(staffOn));
      studioApp.classList.toggle('is-staff', staffOn);
      consoleIdle?.classList.toggle('is-hidden', staffOn);
      if (consolePanel) {
        consolePanel.classList.toggle('is-visible', staffOn);
        consolePanel.setAttribute('aria-hidden', String(!staffOn));
      }
      if (studioTitle) studioTitle.textContent = staffOn ? 'Staff console.' : 'Ranks & roles.';
      toast(staffOn ? 'Staff mode on — preview tools only.' : 'Staff mode off.');
    });

    rankCards.forEach((card) => {
      card.addEventListener('click', () => {
        rankCards.forEach((item) => {
          const active = item === card;
          item.classList.toggle('is-active', active);
          item.setAttribute('aria-pressed', String(active));
        });
        toast(card.dataset.rank + ' rank preview. Ranks are cosmetic.');
      });
    });

    $$('[data-console-action]', studioApp).forEach((button) => {
      button.addEventListener('click', () => toast('Preview only — staff tools are not connected.'));
    });
  }

  /* ---------- Liquid iridescent hero ---------- */
  function initLiquid() {
    const canvas = document.getElementById('liquid-canvas');
    if (!canvas) return;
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
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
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
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return;
    }
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const positionLocation = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(positionLocation);
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

    const resolutionLocation = gl.getUniformLocation(program, 'u_res');
    const timeLocation = gl.getUniformLocation(program, 'u_time');
    const startTime = performance.now();
    let rafId = 0;
    let running = false;
    let inView = true;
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
      rafId = requestAnimationFrame(frame);
      if (now - lastDraw < 33) return;
      lastDraw = now;
      draw(now);
    }

    function start() {
      if (running || reduceMotion.matches || !inView || document.hidden) return;
      running = true;
      lastDraw = performance.now() - 33;
      rafId = requestAnimationFrame(frame);
    }

    function stop() {
      running = false;
      cancelAnimationFrame(rafId);
    }

    draw(performance.now());
    requestAnimationFrame(() => canvas.classList.add('is-ready'));

    if ('IntersectionObserver' in window) {
      const heroObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          inView = entry.isIntersecting;
          if (inView) start();
          else stop();
        });
      }, { threshold: 0.02 });
      heroObserver.observe(canvas);
    } else {
      start();
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
      else start();
    });

    window.addEventListener('resize', () => {
      if (!running) draw(performance.now());
    });

    if (typeof reduceMotion.addEventListener === 'function') {
      reduceMotion.addEventListener('change', () => {
        if (reduceMotion.matches) {
          stop();
          draw(performance.now());
        } else {
          start();
        }
      });
    }

    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      stop();
    });
  }

  initLiquid();
})();
