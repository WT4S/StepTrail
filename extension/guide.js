// Guide Me (0.23): walks someone through a guide on the real website.
// Added to the page by background.js while a Guide Me run is going, and again
// after every page load. It finds the button for the current step, puts a gold
// ring around it with a small card, and moves on when that button is clicked.
// If the button can't be found, the card shows the step's screenshot instead.
// It never reads what is typed into the page.
(() => {
  // Only one copy per page. A newer copy (after StepTrail reloads) replaces it.
  if (window.__stepTrailGuide && window.__stepTrailGuide.alive()) { window.__stepTrailGuide.refresh(); return; }
  if (window.__stepTrailGuide) window.__stepTrailGuide.retire();
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch { return false; } };
  let retired = false;

  const GOLD = '#C9A227';
  const send = (msg) => (retired || !alive() ? Promise.resolve(null) : chrome.runtime.sendMessage(msg).catch(() => null));

  // ---------- Overlay: lives in a shadow root so the site's styles can't touch it ----------
  const host = document.createElement('steptrail-guide');
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      * { box-sizing: border-box; }
      .ring { position: fixed; border: 3px solid ${GOLD}; border-radius: 8px; box-shadow: 0 0 0 4px rgba(17,17,17,.75), 0 0 0 100vmax rgba(15,15,15,.38); pointer-events: none; display: none; transition: all .15s; }
      .ring::after { content: ''; position: absolute; inset: -9px; border: 3px solid ${GOLD}; border-radius: 12px; animation: pulse 1.4s ease-out infinite; }
      @keyframes pulse { from { opacity: .9; transform: scale(1); } to { opacity: 0; transform: scale(1.15); } }
      .card { position: fixed; right: 20px; bottom: 20px; width: 340px; max-width: calc(100vw - 40px); background: #111; color: #F2F2F2; border: 1px solid ${GOLD}; border-radius: 14px; padding: 14px 16px 12px; font: 14px/1.45 -apple-system, 'Segoe UI', Roboto, sans-serif; box-shadow: 0 12px 40px rgba(0,0,0,.45); pointer-events: auto; }
      .card.left { right: auto; left: 20px; }
      .top { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
      .brand { color: ${GOLD}; font-weight: 700; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; flex: 1; }
      .count { color: #BDBDBD; font-size: 12px; }
      .x { background: none; border: 0; color: #BDBDBD; font-size: 18px; line-height: 1; cursor: pointer; padding: 0 2px; }
      .x:hover { color: #fff; }
      .bar { height: 4px; background: #333; border-radius: 2px; margin-bottom: 10px; overflow: hidden; }
      .bar i { display: block; height: 100%; background: ${GOLD}; }
      .text { font-size: 16px; font-weight: 600; color: #fff; margin-bottom: 6px; }
      .text b { color: ${GOLD}; }
      .tip { background: #2A2410; border-left: 3px solid ${GOLD}; padding: 6px 9px; border-radius: 6px; font-size: 13px; margin: 6px 0; }
      .tip.warn { background: #3A1614; border-left-color: #E5534B; }
      .note { color: #BDBDBD; font-size: 13px; margin: 4px 0 6px; }
      .shot { position: relative; margin: 8px 0 4px; border-radius: 8px; overflow: hidden; border: 1px solid #333; }
      .shot img { display: block; width: 100%; }
      .shot .hl { position: absolute; border: 2px solid ${GOLD}; border-radius: 4px; box-shadow: 0 0 0 2px rgba(17,17,17,.8); }
      .btns { display: flex; gap: 8px; margin-top: 10px; }
      .btns .sp { flex: 1; }
      button.b { background: transparent; color: #F2F2F2; border: 1px solid #444; border-radius: 8px; padding: 6px 12px; font: inherit; font-size: 13px; cursor: pointer; }
      button.b:hover { border-color: ${GOLD}; color: ${GOLD}; }
      button.b:disabled { opacity: .35; cursor: default; border-color: #444; color: #F2F2F2; }
      button.b.main { background: ${GOLD}; border-color: ${GOLD}; color: #111; font-weight: 700; }
      button.b.main:hover { color: #111; filter: brightness(1.08); }
      a.go { color: ${GOLD}; }
    </style>
    <div class="ring"></div>
    <div class="card" role="dialog" aria-label="StepTrail Guide Me"></div>`;
  const ring = root.querySelector('.ring');
  const card = root.querySelector('.card');
  (document.body || document.documentElement).appendChild(host);

  // ---------- Finding the element ----------
  const norm = (s) => String(s || '').replace(/[\s\u200b-\u200d\ufeff]+/g, ' ').replace(/\u2026$/, '').trim().toLowerCase();
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
  };
  // Text recorded with a cut-off ("Housing Applica...") still matches the start.
  const sameText = (a, b) => {
    a = norm(a); b = norm(b);
    if (!a || !b) return false;
    return a === b || (b.length >= 12 && a.startsWith(b.slice(0, -1))) || (a.length >= 12 && b.startsWith(a.slice(0, -1)));
  };
  const labelOf = (el) => {
    if (el.getAttribute('aria-label')) return el.getAttribute('aria-label');
    if (el.labels && el.labels[0]) return el.labels[0].innerText;
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return l.innerText; }
    return '';
  };
  const CANDIDATES = 'a, button, input, select, textarea, label, summary, [role], [onclick], [tabindex], li, td, span, div';

  // Best match for a step's fingerprint, or null. Old steps with no fingerprint
  // fall back to the quoted words in the step text, e.g. Click "Search".
  function findElement(step) {
    const fp = step.fp;
    const tryOne = (el) => (el && visible(el) ? el : null);
    if (fp && !fp.weak) {
      if (fp.id) { const el = document.getElementById(fp.id); if (tryOne(el) && el.tagName.toLowerCase() === fp.tag) return el; }
      for (const [k, v] of Object.entries(fp.attrs || {})) {
        const el = tryOne(document.querySelector(`[${k}="${CSS.escape(v)}"]`));
        if (el) return el;
      }
      if (fp.name) { const el = tryOne(document.querySelector(`${fp.tag}[name="${CSS.escape(fp.name)}"]`)); if (el) return el; }
      // Score every element with the same tag (or role) and keep the best.
      let pathEl = null;
      try { pathEl = fp.path ? document.querySelector(fp.path) : null; } catch { /* bad selector */ }
      const pool = document.querySelectorAll(fp.role ? `${fp.tag}, [role="${CSS.escape(fp.role)}"]` : fp.tag);
      let best = null, bestScore = 0;
      for (const el of pool) {
        if (!visible(el)) continue;
        let score = 0;
        const txt = el.innerText || el.value && el.type && /submit|button|reset/.test(el.type) && el.value || '';
        if (fp.text && sameText(txt, fp.text)) score += 6;
        if (fp.label && (sameText(labelOf(el), fp.label) || sameText(txt, fp.label))) score += 5;
        if (fp.aria && sameText(el.getAttribute('aria-label'), fp.aria)) score += 4;
        if (fp.placeholder && sameText(el.getAttribute('placeholder'), fp.placeholder)) score += 3;
        if (fp.title && sameText(el.getAttribute('title'), fp.title)) score += 2;
        if (fp.href && el.href) { try { const u = new URL(el.href); if (u.origin + u.pathname === fp.href) score += 4; } catch { /* odd link */ } }
        if (fp.type && (el.getAttribute('type') || '').toLowerCase() === fp.type) score += 1;
        if (el === pathEl) score += 3;
        // Near the spot it was recorded at (same window width only).
        if (fp.box && fp.win && Math.abs(fp.win.w - innerWidth) < 40) {
          const r = el.getBoundingClientRect();
          const d = Math.hypot(r.left + scrollX - fp.box.x, r.top + scrollY - fp.box.y);
          if (d < 30) score += 2; else if (d < 150) score += 1;
        }
        if (score > bestScore) { best = el; bestScore = score; }
      }
      if (best && bestScore >= 5) return best;
      if (pathEl && visible(pathEl) && pathEl.tagName.toLowerCase() === fp.tag) return pathEl;
    }
    // No fingerprint (guides recorded before v0.22): use the quoted label.
    const m = /"([^"]+)"/.exec(step.text || '');
    if (m) {
      const want = m[1];
      let best = null;
      for (const el of document.querySelectorAll(CANDIDATES)) {
        if (!visible(el)) continue;
        const t = el.matches('input, select, textarea') ? labelOf(el) || el.getAttribute('placeholder') : el.innerText;
        if (sameText(t, want) || sameText(el.getAttribute('aria-label'), want)) {
          // Prefer the smallest matching element (the button, not its whole row).
          const area = el.getBoundingClientRect().width * el.getBoundingClientRect().height;
          if (!best || area < best.area) best = { el, area };
        }
      }
      if (best) return best.el;
    }
    return null;
  }

  // ---------- Showing a step ----------
  let data = null;       // { step, i, total, title } from background.js
  let target = null;     // the element being pointed at
  let searchTimer = null, follow = null;
  const isField = (el) => el && (el.matches('select, textarea, [contenteditable="true"]') || (el.tagName === 'INPUT' && !/^(submit|button|reset|image|checkbox|radio)$/i.test(el.type)));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/"([^"]+)"/g, '"<b>$1</b>"');

  function placeRing() {
    if (!target || !target.isConnected) { ring.style.display = 'none'; return; }
    const r = target.getBoundingClientRect();
    ring.style.display = 'block';
    ring.style.left = (r.left - 5) + 'px'; ring.style.top = (r.top - 5) + 'px';
    ring.style.width = (r.width + 10) + 'px'; ring.style.height = (r.height + 10) + 'px';
    // Keep the card out of the way: move it left when the ring is low on the right.
    card.classList.toggle('left', r.left + r.width / 2 > innerWidth / 2 && r.bottom > innerHeight - card.offsetHeight - 40);
  }
  function startFollow() {
    cancelAnimationFrame(follow);
    const loop = () => { placeRing(); follow = requestAnimationFrame(loop); };
    loop();
  }

  function render(mode) {
    const { step, i, total } = data;
    const n = data.n || i + 1;            // step number shown (skipped "Go to" steps not counted)
    const first = data.first || 0;        // Back stops here
    const tip = step.tip && step.tip.text ? `<div class="tip${step.tip.kind === 'warn' ? ' warn' : ''}">${fmt(step.tip.text)}</div>` : '';
    let extra = '';
    const nextWord = n === total ? 'Finish' : 'Next';
    if (mode === 'missing') {
      const hl = step.hl ? `<div class="hl" style="left:${step.hl.x * 100}%;top:${step.hl.y * 100}%;width:${step.hl.w * 100}%;height:${step.hl.h * 100}%"></div>` : '';
      let where = '';
      try {
        const u = new URL(step.url);
        if (step.url && (u.host !== location.host || u.pathname !== location.pathname)) where = ` It was on <a class="go" href="${esc(step.url)}">this page</a>.`;
      } catch { /* no address */ }
      extra = `<div class="note">I couldn't find this on the page, so here's how it looked.${where} Do it yourself, then press ${nextWord}.</div>` +
        (step.image ? `<div class="shot"><img src="${step.image}" alt="">${hl}</div>` : '');
    } else if (mode === 'field') {
      extra = `<div class="note">Fill it in, then press ${nextWord} (or click away from the box).</div>`;
    } else if (mode === 'found') {
      extra = '<div class="note">Click the highlighted spot to keep going.</div>';
    } else if (mode === 'done') {
      extra = '<div class="note">That\'s every step. Nice work.</div>';
    }
    const done = mode === 'done';
    const last = !done && n === total; // 0.23.2: last step says Finish
    card.innerHTML = `
      <div class="top"><span class="brand">StepTrail \u00b7 Guide Me</span><span class="count">${done ? 'Done' : `Step ${n} of ${total}`}</span><button class="x" title="Stop Guide Me" aria-label="Stop Guide Me">\u00d7</button></div>
      <div class="bar"><i style="width:${done ? 100 : Math.round(((n - 1) / total) * 100)}%"></i></div>
      <div class="text">${done ? esc(data.title) : fmt(step.text)}</div>${done ? '' : tip}${extra}
      <div class="btns">${done ? '<span class="sp"></span><button class="b main" data-a="stop">Done</button>' :
        `<button class="b" data-a="back"${i <= first ? ' disabled' : ''}>Back</button><span class="sp"></span>${last
          ? '<button class="b main" data-a="next">Finish</button>'
          : `<button class="b${mode === 'found' ? '' : ' main'}" data-a="next">${mode === 'found' ? 'Skip' : 'Next'}</button>`}`}</div>`;
    card.querySelector('.x').onclick = stop;
    card.querySelectorAll('[data-a]').forEach((b) => {
      b.onclick = () => (b.dataset.a === 'back' ? go(-1) : b.dataset.a === 'next' && !last ? go(1) : stop());
    });
  }

  function show(d) {
    clearInterval(searchTimer); cancelAnimationFrame(follow);
    target = null; ring.style.display = 'none'; card.classList.remove('left');
    data = d;
    if (!d || d.stopped) { cleanup(); return; }
    // Past the last step: the run is over. Show "done" briefly, then close.
    if (d.done) { render('done'); send({ type: 'guide:stop' }); setTimeout(() => { if (!retired) cleanup(); }, 2500); return; }
    const step = d.step;
    // Start steps and notes have nothing to click.
    if (step.kind === 'start') {
      try { if (new URL(step.url).host === location.host) { go(1); return; } } catch { /* fall through */ }
    }
    // A "new tab opens" step once Guide Me is already in that tab: nothing to do.
    if (step.kind === 'newtab') {
      try { if (new URL(step.url).host === location.host) { go(1); return; } } catch { /* fall through */ }
    }
    if (step.kind === 'note' || step.kind === 'newtab' || (!step.fp && !/"[^"]+"/.test(step.text || '') && step.kind !== 'click')) { render('info'); return; }
    // Pages often draw buttons a moment after loading: keep looking for up to 4 seconds.
    const started = Date.now();
    const attempt = () => {
      const el = findElement(step);
      if (el) {
        clearInterval(searchTimer);
        target = el;
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        render(isField(el) ? 'field' : 'found');
        if (step.miss) send({ type: 'guide:miss', from: d.i, missed: false }); // found now: clear the old mark
        startFollow();
        return true;
      }
      if (Date.now() - started > 4000) { clearInterval(searchTimer); render('missing'); send({ type: 'guide:miss', from: d.i, missed: true }); }
      return false;
    };
    render('info');
    card.querySelector('.note') || card.querySelector('.text').insertAdjacentHTML('afterend', '<div class="note">Looking for it on the page...</div>');
    if (!attempt()) searchTimer = setInterval(attempt, 300);
  }

  // Each move says which step it is moving from, so a second copy of the same
  // move (another tab, a page that loaded twice) is ignored instead of skipping a step.
  let busy = false;
  async function go(delta, wait = 0) {
    if (busy) return;
    busy = true;
    try {
      const next = send({ type: 'guide:go', delta, from: data ? data.i : undefined });
      if (wait) await new Promise((r) => setTimeout(r, wait)); // let the page react first
      show(await next);
    } finally { busy = false; }
  }
  // Finish and the x end Guide Me right away, in every tab.
  function stop() { send({ type: 'guide:stop' }); cleanup(); } // send first: cleanup blocks sending
  function cleanup() {
    clearInterval(searchTimer); cancelAnimationFrame(follow);
    retired = true;
    host.remove();
    document.removeEventListener('pointerdown', onPointer, true);
    document.removeEventListener('change', onChange, true);
    window.__stepTrailGuide = null;
  }

  // The highlighted button was clicked: move on. pointerdown comes before the
  // page reacts, so the next step is saved even if the click loads a new page.
  function onPointer(e) {
    if (!target || !e.isTrusted || host.contains(e.target) || e.composedPath().includes(host)) return;
    const hit = target.contains(e.target) || (target.labels && [...target.labels].some((l) => l.contains(e.target)));
    if (!hit || isField(target)) return;
    target = null; ring.style.display = 'none';
    // 0.23.3: the move is sent now (before a new page or tab opens); the next card shows a moment later.
    go(1, 450);
  }
  // A box was filled in or a choice picked (the value itself is never read).
  function onChange(e) {
    if (target && isField(target) && (e.target === target || target.contains(e.target))) { target = null; ring.style.display = 'none'; go(1); }
  }
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('change', onChange, true);
  // Esc stops nothing on the site; Alt+Right / Alt+Left move between steps.
  document.addEventListener('keydown', (e) => {
    if (retired || !e.altKey) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
  }, true);

  // Another Guide Me run started somewhere else: this one stops.
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || retired) return;
    if (msg.type === 'guide:end') cleanup();
    if (msg.type === 'guide:refresh') refresh(); // the step moved on from another tab
  });

  const refresh = async () => show(await send({ type: 'guide:get' }));
  window.__stepTrailGuide = { alive, refresh, retire: cleanup };
  refresh();
})();
