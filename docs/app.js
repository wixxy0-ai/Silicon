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
