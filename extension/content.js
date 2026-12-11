// Added to pages only while a recording is active, and removed from new pages when it stops.
// Never records what you type: steps say which field to fill, not its value.
(() => {
  // Injected only while recording; guard against running twice in one page.
  // A copy left over from before StepTrail was reloaded or updated can't send
  // anything any more, so a fresh copy retires it and takes over.
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch { return false; } };
  const prev = window.__stepTrailRecorder;
  if (prev && prev.alive()) return;
  if (prev) prev.retire();
  let retired = false;
  window.__stepTrailRecorder = { alive, retire: () => { retired = true; } };
  let recording = false;

  chrome.storage.local.get('recording').then(({ recording: r }) => { recording = !!r; });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && 'recording' in changes) recording = !!changes.recording.newValue;
  });

  const INTERACTIVE = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="option"], [role="combobox"], [contenteditable="true"], [onclick]';

  function clean(s, max = 60) {
    s = (s || '').replace(/[\s\u200b-\u200d\ufeff]+/g, ' ').trim()
      // Drop decorative emoji/icons at the start, e.g. "🏫 School Directory".
      .replace(/^[\p{Extended_Pictographic}\uFE0F\u20E3\s]+/u, '').trim();
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  // Tidy a label: drop required stars, "(optional)" and trailing colons.
  function tidyLabel(s) {
    s = (s || '').replace(/\s+/g, ' ')
      .replace(/\((optional|required)\)/gi, '')
      .replace(/[*:]+\s*$/g, '').replace(/^\s*[*]+/, '')
      .trim();
    return clean(s);
  }

  function isField(el) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    return tag === 'select' || tag === 'textarea' || el.isContentEditable ||
      (tag === 'input' && !['submit', 'button', 'reset', 'image'].includes(type));
  }

  // Short visible text that reads like a label (not a paragraph, not a field).
  function labelText(node) {
    if (!node || node.nodeType !== 1) return '';
    if (node.matches('input, select, textarea, button') || node.querySelector('input, select, textarea, button')) return '';
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return '';
    const t = tidyLabel(node.innerText || '');
    return t && t.length <= 60 ? t : '';
  }

  // Many sites put a label above or beside a box without linking them in the
  // page code. Look at what's just before the box, then step outwards.
  function textNodeLabel(n) {
    return n && n.nodeType === 3 ? tidyLabel(n.textContent) : '';
  }

  function nearbyLabel(el) {
    const type = (el.getAttribute('type') || '').toLowerCase();
    // Checkboxes and radio buttons usually have their words right after them.
    if (type === 'checkbox' || type === 'radio') {
      const after = textNodeLabel(el.nextSibling) || labelText(el.nextElementSibling);
      if (after) return after;
    }
    // Words typed right before the box, e.g. "Phone: [    ]".
    const before = textNodeLabel(el.previousSibling);
    if (before && before.length <= 60) return before;
    let node = el;
    for (let depth = 0; depth < 4 && node && node !== document.body; depth++) {
      let prev = node.previousElementSibling;
      for (let hops = 0; prev && hops < 3; hops++, prev = prev.previousElementSibling) {
        const t = labelText(prev);
        if (t) return t;
        if (prev.matches('input, select, textarea') || prev.querySelector('input, select, textarea')) break;
      }
      // Stop climbing once the container holds other fields too.
      const parent = node.parentElement;
      if (!parent || parent.querySelectorAll('input, select, textarea').length > 1) break;
      node = parent;
    }
    return '';
  }

  function labelFor(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return tidyLabel(aria);
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const t = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ');
      if (tidyLabel(t)) return tidyLabel(t);
    }
    if (el.labels && el.labels.length) {
      const t = tidyLabel(el.labels[0].innerText);
      if (t) return t;
    }
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l && tidyLabel(l.innerText)) return tidyLabel(l.innerText);
    }
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' && ['submit', 'button', 'reset'].includes(el.type)) return clean(el.value);
    if (isField(el)) {
      // For boxes: the visible label wins over the grey example text inside.
      const near = nearbyLabel(el);
      if (near) return near;
      if (el.title) return tidyLabel(el.title);
      if (el.placeholder) return tidyLabel(el.placeholder);
      if (el.name) return clean(el.name.replace(/[_-]+/g, ' '));
      return '';
    }
    const text = clean(el.innerText || el.textContent);
    if (text) return text;
    if (el.title) return clean(el.title);
    const img = el.querySelector && el.querySelector('img[alt]');
    if (img) return clean(img.alt);
    if (el.name) return clean(el.name.replace(/[_-]+/g, ' '));
    return '';
  }

  function describe(el) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const role = el.getAttribute('role');
    const label = labelFor(el);
    const q = label ? `"${label}"` : '';

    if (tag === 'select' || role === 'combobox') return `Choose an option from ${q || 'the dropdown'}`;
    if (tag === 'input' && type === 'checkbox' || role === 'checkbox') return `Check ${q || 'the box'}`;
    if (tag === 'input' && type === 'radio' || role === 'radio') return `Select ${q || 'the option'}`;
    if (tag === 'input' && type === 'file') return `Click ${q || 'the upload button'} and choose your file`;
    if (tag === 'textarea' || (tag === 'input' && !['submit', 'button', 'reset', 'image'].includes(type)) || el.isContentEditable) {
      return `Click the ${q ? q + ' ' : ''}field and type your answer`;
    }
    return label ? `Click ${q}` : 'Click here';
  }

  // ---- Fingerprint (0.22): what Guide Me needs to find this button again later. ----
  // Only the element's own label, attributes and place on the page. Never what is
  // typed in a box (no .value of fields is read).
  const STABLE_ATTRS = ['data-testid', 'data-test', 'data-qa', 'data-cy', 'data-id', 'data-action'];
  // Ids that look machine-made (long numbers or random strings) change between visits.
  const looksRandom = (id) => /\d{4,}|[a-f0-9]{8,}|^(ember|react|mui|radix|headlessui|:r)/i.test(id);
  // Short CSS path, e.g. "#main > div:nth-of-type(2) > button:nth-of-type(1)".
  function cssPath(el) {
    const parts = [];
    for (let node = el, depth = 0; node && node.nodeType === 1 && node !== document.documentElement && depth < 7; node = node.parentElement, depth++) {
      if (node.id && !looksRandom(node.id)) { parts.unshift('#' + CSS.escape(node.id)); break; }
      const tag = node.tagName.toLowerCase();
      const same = node.parentElement ? [...node.parentElement.children].filter((c) => c.tagName === node.tagName) : [];
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag);
    }
    return parts.join(' > ');
  }
  function fingerprint(el, weak) {
    const r = el.getBoundingClientRect();
    const attrs = {};
    for (const a of STABLE_ATTRS) if (el.getAttribute(a)) attrs[a] = clean(el.getAttribute(a), 80);
    const a = el.closest && el.closest('a[href]');
    let href = '';
    try { if (a) { const u = new URL(a.href); href = u.origin + u.pathname; } } catch { /* odd link */ }
    return {
      v: 1,
      tag: el.tagName.toLowerCase(),
      type: (el.getAttribute('type') || '').toLowerCase() || undefined,
      role: el.getAttribute('role') || undefined,
      label: labelFor(el) || undefined,
      text: isField(el) ? undefined : (clean(el.innerText || el.textContent, 80) || undefined),
      aria: el.getAttribute('aria-label') ? clean(el.getAttribute('aria-label'), 80) : undefined,
      id: el.id && !looksRandom(el.id) ? el.id : undefined,
      name: el.getAttribute('name') || undefined,
      placeholder: el.getAttribute('placeholder') ? clean(el.getAttribute('placeholder'), 80) : undefined,
      title: el.getAttribute('title') ? clean(el.getAttribute('title'), 80) : undefined,
      href: href || undefined,
      attrs: Object.keys(attrs).length ? attrs : undefined,
      path: cssPath(el),
      // Place on the whole page (not just the visible part), and the window size then.
      box: { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) },
      win: { w: innerWidth, h: innerHeight },
      page: location.pathname,
      frame: window.top === window ? undefined : true,
      weak: weak || undefined, // true: a click on blank space, not a real button
    };
  }

  function pickTarget(raw) {
    if (!(raw instanceof Element)) return null;
    const el = raw.closest(INTERACTIVE) || raw;
    // A <label> wrapping an input: point at the label but describe the input.
    return el;
  }

  function send(msg) {
    if (retired || !alive()) return;
    chrome.runtime.sendMessage(msg).catch(() => {});
  }
  function sendAndWait(msg) {
    if (retired || !alive()) return Promise.resolve();
    return chrome.runtime.sendMessage(msg).catch(() => {});
  }

  // A link that opens in a new tab: the browser switches tabs before the
  // screenshot can be taken, so hold the link until the step is captured,
  // then open it ourselves.
  function newTabLink(el) {
    const a = el.closest && el.closest('a[href]');
    if (!a) return null;
    const t = (a.getAttribute('target') || '').toLowerCase();
    if (!t || t === '_self' || t === '_parent' || t === '_top') return null;
    if (/^(javascript|mailto|tel):/i.test(a.getAttribute('href') || '')) return null;
    return a;
  }
  let heldLink = null;

  // One step per form box: clicking a dropdown to open it and again to pick
  // an option, or clicking into a box you just tabbed to, shouldn't repeat it.
  let lastField = null, lastFieldAt = 0;
  function isRepeat(el) {
    return isField(el) && el === lastField && Date.now() - lastFieldAt < 8000;
  }
  function remember(el) {
    if (isField(el)) { lastField = el; lastFieldAt = Date.now(); } else { lastField = null; }
  }

  function step(el, rect, extra) {
    remember(el);
    return sendAndWait({
      ...(extra || {}),
      type: 'click',
      text: describe(el) + (extra && extra.beforeNewTab ? ' (it opens in a new tab)' : ''),
      kind: 'click',
      rect,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      fp: (() => { try { return fingerprint(el, extra && extra.weak); } catch { return null; } })(),
    });
  }

  // A form box you land in without clicking it counts as a step too:
  // reached with the Tab key, or focused by the page itself (e.g. the first
  // box of a form that just opened).
  window.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!recording || retired || !(el instanceof Element) || !isField(el)) return;
    if (isRepeat(el)) return;
    // Give a click on this box a moment to register first.
    setTimeout(() => {
      if (isRepeat(el) || document.activeElement !== el) return;
      const r = el.getBoundingClientRect();
      step(el, { x: r.left, y: r.top, w: r.width, h: r.height });
    }, 80);
  }, true);

  window.addEventListener('click', (e) => {
    if (!heldLink || !e.isTrusted || e.button !== 0) return;
    const { a, done } = heldLink;
    heldLink = null;
    if (!a.contains(e.target) || e.defaultPrevented) return;
    e.preventDefault();
    const rel = (a.getAttribute('rel') || '').toLowerCase();
    const features = /noopener|noreferrer/.test(rel) ? 'noopener' : '';
    done.then(() => window.open(a.href, a.getAttribute('target'), features));
  }, true);

  window.addEventListener('pointerdown', (e) => {
    if (!recording || retired || !e.isTrusted || e.button !== 0) return;
    const el = pickTarget(e.target);
    if (!el) return;
    const link = !(e.metaKey || e.ctrlKey || e.shiftKey) && newTabLink(el);
    if (link) {
      const r = link.getBoundingClientRect();
      const done = step(link, { x: r.left, y: r.top, w: r.width, h: r.height }, { beforeNewTab: true });
      heldLink = { a: link, done: Promise.race([done, new Promise((res) => setTimeout(res, 2500))]) };
      return;
    }
    let describeEl = el;
    if (el.tagName === 'LABEL' && el.control) describeEl = el.control;
    if (isRepeat(describeEl)) { remember(describeEl); return; }
    const r = el.getBoundingClientRect();
    // Ignore huge targets (e.g. clicking blank page background).
    const huge = r.width * r.height > window.innerWidth * window.innerHeight * 0.5;
    step(describeEl, huge ? { x: e.clientX - 20, y: e.clientY - 20, w: 40, h: 40 } : { x: r.left, y: r.top, w: r.width, h: r.height }, huge ? { weak: true } : undefined);
  }, true);
})();
