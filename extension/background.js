importScripts('storage.js');

// Chrome allows about 2 captureVisibleTab calls per second, so captures
// (and the storage writes that follow them) run one at a time through this queue.
let queue = Promise.resolve();
let lastCapture = 0;
const MIN_GAP_MS = 550;

function enqueue(task) {
  queue = queue.then(task).catch((err) => console.warn('[StepTrail]', err));
  return queue;
}

async function capture(windowId) {
  const wait = lastCapture + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCapture = Date.now();
  return chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 85 });
}

async function getRecording() {
  const { recording } = await chrome.storage.local.get('recording');
  return recording || null;
}

// The badge is set per tab: "REC" only on tabs being recorded, "!" on a
// recorded tab that moved to a website it can't see yet, and nothing on any
// other tab (recording is paused there).
async function tabBadge(tabId, state) {
  if (state === 'rec') { const r = await getRecording(); if (r && r.paused) state = 'paused'; }
  const text = state === 'paused' ? 'II' : state === 'rec' ? 'REC' : state === 'lost' ? '!' : state === 'go' ? 'GO' : state === 'add' ? '+' : '';
  const title = state === 'paused' ? 'StepTrail: recording paused (click to resume)'
    : state === 'rec' ? 'StepTrail: recording this tab'
    : state === 'lost' ? 'StepTrail: click to keep recording on this website'
    : state === 'go' ? 'StepTrail: click to start recording'
    : state === 'add' ? 'StepTrail: click to record this tab too'
    : 'StepTrail';
  await chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  await chrome.action.setTitle({ tabId, title }).catch(() => {});
  if (text) await chrome.action.setBadgeBackgroundColor({ tabId, color: state === 'paused' ? '#6B6B6B' : state === 'rec' ? '#d93025' : (state === 'go' || state === 'add') ? '#1E7B45' : '#C9A227' }).catch(() => {});
}

// Clears every badge (used when recording stops).
async function setBadge(on) {
  const rec = await getRecording();
  await chrome.action.setBadgeText({ text: '' });
  await chrome.action.setTitle({ title: 'StepTrail' });
  if (!on) {
    const tabs = await chrome.tabs.query({});
    for (const t of tabs) await tabBadge(t.id, 'off');
  } else if (rec) {
    for (const id of rec.tabIds) await tabBadge(id, rec.lostTabId === id ? 'lost' : 'rec');
  }
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return url; }
}

async function addStep(guideId, step) {
  const guide = await WM.getGuide(guideId);
  if (!guide) return;
  guide.steps.push(step);
  try {
    await WM.saveGuide(guide);
    await chrome.storage.local.remove('lastError');
  } catch (err) {
    // Most likely the browser's storage is full (Safari limits this more
    // than Chrome or Edge). Stop recording and tell the person why.
    console.warn('[StepTrail] could not save step', err);
    await chrome.storage.local.remove('recording');
    await setBadge(false);
    await removeRecorderAndAccess();
    await chrome.storage.local.set({ lastError: {
      message: 'Recording stopped: the browser ran out of room to save screenshots. Export and delete older guides, then try again.',
      at: Date.now(),
    } });
  }
}

// ---------- Access only to the tab you're recording ----------
// No website permissions at all. Clicking the toolbar icon gives the
// extension temporary access to that one tab ("activeTab"); the browser keeps
// it while you stay on the same website and drops it when you leave the site
// or close the tab. So there is no permission prompt, and between recordings
// the extension can't see any page.

async function injectInto(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
}

// Called when the pop-up opens during a recording. Opening the pop-up gives
// access to that tab, but a tab only joins the recording if it's already part
// of it (e.g. it moved to another website) or you press "Record this tab too".
// Any other tab stays paused.
async function resumeIn(tabId, add) {
  const rec = await getRecording();
  if (!rec || tabId == null) return { recording: false };
  const known = rec.tabIds.includes(tabId);
  if (!known && !add) return { recording: true, covered: false, otherTab: true };
  try {
    await injectInto(tabId);
  } catch (err) {
    return { recording: true, covered: false, otherTab: !known, blocked: true };
  }
  if (!known) rec.tabIds.push(tabId);
  if (rec.lostTabId === tabId) rec.lostTabId = null;
  await chrome.storage.local.set({ recording: rec });
  await tabBadge(tabId, 'rec');
  return { recording: true, covered: true };
}

// Re-add the recorder after each page load in a recorded tab. This only
// works while the browser still allows access (same website); otherwise the
// icon shows "!" so you know to click it.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  const rec = await getRecording();
  if (!rec || !rec.tabIds.includes(tabId)) return;
  try {
    await injectInto(tabId);
    if (rec.lostTabId === tabId) { rec.lostTabId = null; await chrome.storage.local.set({ recording: rec }); }
    await tabBadge(tabId, 'rec');
  } catch {
    rec.lostTabId = tabId;
    await chrome.storage.local.set({ recording: rec });
    await tabBadge(tabId, 'lost');
  }
});

async function removeRecorderAndAccess() {
  // Nothing to hand back: access was never granted beyond the recorded tabs.
}

let startLock = Promise.resolve();
function startRecording(title, tabId, guideId, trailId) {
  const run = startLock.then(() => startRecordingNow(title, tabId, guideId, trailId));
  startLock = run.catch(() => {});
  return run;
}

async function startRecordingNow(title, tabId, guideId, trailId) {
  const current = await getRecording();
  if (current) return current.guideId;
  const tab = tabId != null
    ? await chrome.tabs.get(tabId)
    : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!tab || !/^https?:/.test(tab.url || '')) {
    throw new Error('Open the website you want to record, then click the extension icon and press Start recording.');
  }
  try {
    await injectInto(tab.id);
  } catch {
    throw new Error('This page can\'t be recorded. Click the extension icon on the page itself and press Start recording.');
  }
  const armed = await getArmed();
  if (armed) await disarm(armed.tabId);
  // Either add steps to an existing guide, or start a new one.
  const existing = guideId ? await WM.getGuide(guideId) : null;
  // A new guide goes into the trail you picked, or else the trail that
  // collects this website automatically, or else Unfiled.
  const trail = trailId === 'auto' || trailId == null ? await WM.trailForUrl(tab.url) : trailId || null;
  const guide = existing || await WM.newGuide(title || tab.title || 'Untitled walkthrough', trail);
  await chrome.storage.local.set({ recording: { guideId: guide.id, startedAt: Date.now(), tabIds: [tab.id], lostTabId: null, askedTabIds: [] } });
  await tabBadge(tab.id, 'rec');
  // First step: where to start. When adding to a guide that already ends on
  // this website, that step would be a repeat, so it's left out.
  const last = existing && [...existing.steps].reverse().find((st) => st.url);
  if (last && hostOf(last.url) === hostOf(tab.url)) return guide.id;
  await enqueue(async () => {
    const image = await capture(tab.windowId);
    await addStep(guide.id, {
      id: WM.uid(),
      text: `Go to ${hostOf(tab.url)}`,
      url: tab.url,
      pageTitle: tab.title,
      image,
      hl: null,
      blurs: [],
      kind: 'start',
    });
  });
  return guide.id;
}

// Pause: clicks aren't recorded until you resume. The badge shows II.
async function setPaused(paused) {
  const rec = await getRecording();
  if (!rec) return { recording: false };
  rec.paused = !!paused;
  await chrome.storage.local.set({ recording: rec });
  for (const id of rec.tabIds) await tabBadge(id, rec.lostTabId === id ? 'lost' : 'rec');
  return { paused: rec.paused };
}

async function stopRecording() {
  const rec = await getRecording();
  await chrome.storage.local.remove('recording');
  const armed = await getArmed();
  if (armed && armed.mode === 'add') await disarm(armed.tabId);
  await setBadge(false);
  await queue; // let pending captures finish
  await removeRecorderAndAccess();
  return rec && rec.guideId;
}

async function onClickStep(msg, sender) {
  const rec = await getRecording();
  // Only clicks in a recorded tab that's in front count.
  if (!rec || rec.paused || !sender.tab || !rec.tabIds.includes(sender.tab.id)) return;
  // A link that opens a new tab waits for this capture before opening it
  // (msg.beforeNewTab), so the tab is still in front even if the browser
  // reports otherwise. Every other click must come from the tab in front.
  if (!sender.tab.active && !msg.beforeNewTab) return;
  await enqueue(async () => {
    const image = await capture(sender.tab.windowId);
    const vw = msg.viewport.w, vh = msg.viewport.h;
    const r = msg.rect;
    // Store the highlight as fractions of the viewport so it maps onto the
    // screenshot regardless of screen scaling (devicePixelRatio).
    const pad = 4;
    const hl = r ? {
      x: Math.max(0, (r.x - pad) / vw),
      y: Math.max(0, (r.y - pad) / vh),
      w: Math.min(1, (r.w + pad * 2) / vw),
      h: Math.min(1, (r.h + pad * 2) / vh),
    } : null;
    // Drop the automatic snapshot of a new tab once you click in it.
    const g = await WM.getGuide(rec.guideId);
    const last = g && g.steps[g.steps.length - 1];
    if (last && last.kind === 'newtab' && last.tabId === sender.tab.id) {
      g.steps.pop();
      await WM.saveGuide(g);
    }
    await addStep(rec.guideId, {
      id: WM.uid(),
      text: msg.text,
      url: sender.tab.url,
      pageTitle: sender.tab.title,
      image,
      hl,
      blurs: [],
      kind: msg.kind || 'click',
      fp: msg.fp || undefined, // 0.22: fingerprint so Guide Me can find this element again
    });
  });
}

// ---------- New recording from the dashboard ----------
// The browser only lets StepTrail see a tab once you click its icon there, so
// the dashboard can't start recording by itself. Instead it opens the site and
// "arms" that tab: the icon shows GO, and one click on it (or the keyboard
// shortcut) starts recording straight away, without the pop-up.
async function getArmed() {
  const { armed } = await chrome.storage.local.get('armed');
  return armed || null;
}

async function openForRecording(url, title, guideId, trailId) {
  const tab = await chrome.tabs.create({ url, active: true });
  const old = await getArmed();
  if (old) await disarm(old.tabId);
  await chrome.storage.local.set({ armed: { tabId: tab.id, title, guideId: guideId || null, trailId: trailId || 'auto', mode: 'start', at: Date.now() } });
  await chrome.action.setPopup({ tabId: tab.id, popup: '' });
  await tabBadge(tab.id, 'go');
  return { tabId: tab.id };
}

async function disarm(tabId) {
  const armed = await getArmed();
  await chrome.storage.local.remove('armed');
  if (tabId != null) await chrome.action.setPopup({ tabId, popup: 'popup.html' }).catch(() => {});
  if (armed && armed.mode === 'add' && armed.tabId === tabId) await tabBadge(tabId, 'off');
}

// ---------- Asking to keep recording on a new tab ----------
// While recording, when a new tab opens (a link that opened a new tab, or a
// tab you opened yourself and went to a website in), StepTrail opens its
// pop-up there and asks whether to record that tab too. Tabs that were
// already open are never asked about. StepTrail has no permission to read
// other tabs' addresses, so a tab you open yourself is asked about after its
// second page load (the first is the browser's blank new-tab page).
// The browser still requires a click on the StepTrail icon before it lets
// StepTrail see a tab, so "Yes" turns the icon into a green + and that one
// click adds the tab.
let askLock = Promise.resolve();
function locked(fn) {
  const run = askLock.then(fn);
  askLock = run.catch(() => {});
  return run;
}
chrome.tabs.onCreated.addListener((tab) => locked(async () => {
  const rec = await getRecording();
  if (!rec) return;
  const fromLink = tab.openerTabId != null;
  rec.newTabs = { ...(rec.newTabs || {}), [tab.id]: { loads: 0, ready: false, fromLink } };
  await chrome.storage.local.set({ recording: rec });
}));
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete') return;
  return locked(async () => {
    const rec = await getRecording();
    const nt = rec && rec.newTabs && rec.newTabs[tabId];
    if (!nt || nt.declined) return;
    nt.loads += 1;
    nt.asked = false; // a new page in a tab that wasn't added yet: ask again
    if (nt.fromLink || nt.loads >= 2) nt.ready = true;
    await chrome.storage.local.set({ recording: rec });
    if (nt.ready && tab.active) await ask(tab, rec);
  });
});
chrome.tabs.onActivated.addListener(({ tabId }) => locked(async () => {
  const rec = await getRecording();
  const nt = rec && rec.newTabs && rec.newTabs[tabId];
  if (!nt || nt.asked || !nt.ready) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) await ask(tab, rec);
}));
async function autoTabsOn() {
  return chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => false);
}

// With "Record new tabs automatically" on, a new tab joins the recording
// right away and its first screen is captured as a step. If the next thing
// you do is click in that tab, that snapshot is dropped silently (the click's
// own step shows the same page).
async function autoAdd(tab, rec) {
  if (!/^https?:/.test(tab.url || '')) return false; // blank/new-tab pages: wait for a site
  try { await injectInto(tab.id); } catch { return false; }
  rec.tabIds.push(tab.id);
  rec.newTabs[tab.id].asked = true;
  await chrome.storage.local.set({ recording: rec });
  await tabBadge(tab.id, 'rec');
  const guideId = rec.guideId;
  await enqueue(async () => {
    const image = await capture(tab.windowId);
    await addStep(guideId, {
      id: WM.uid(), text: `A new tab opens: ${tab.title || hostOf(tab.url)}`, url: tab.url, pageTitle: tab.title,
      image, hl: null, blurs: [], kind: 'newtab', tabId: tab.id,
    });
  });
  return true;
}

async function ask(tab, rec) {
  if (rec.tabIds.includes(tab.id) || rec.paused) return;
  if (await autoTabsOn()) { await autoAdd(tab, rec); return; }
  const armed = await getArmed();
  if (armed && armed.tabId === tab.id) return; // already said Yes: the + is waiting for a click
  rec.newTabs[tab.id].asked = true;
  await chrome.storage.local.set({ recording: rec });
  try {
    await chrome.action.setPopup({ tabId: tab.id, popup: 'popup.html?ask=1' });
    await chrome.action.openPopup({ windowId: tab.windowId });
  } catch (err) {
    console.warn('[StepTrail] could not ask', err);
  } finally {
    const armedNow = await getArmed();
    if (!(armedNow && armedNow.tabId === tab.id)) await chrome.action.setPopup({ tabId: tab.id, popup: 'popup.html' }).catch(() => {});
  }
}

// "Yes" in the question: one click on the icon (or the shortcut) adds the tab.
async function armAdd(tabId) {
  const rec = await getRecording();
  if (!rec) return { ok: false };
  const old = await getArmed();
  if (old && old.tabId !== tabId) await disarm(old.tabId);
  await chrome.storage.local.set({ armed: { tabId, mode: 'add', at: Date.now() } });
  await chrome.action.setPopup({ tabId, popup: '' });
  await tabBadge(tabId, 'add');
  blinkAdd(tabId);
  return { ok: true };
}
// Flash the green + a few times so it's easy to spot on the toolbar.
async function blinkAdd(tabId) {
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 450));
    const armed = await getArmed();
    if (!armed || armed.tabId !== tabId || armed.mode !== 'add') return;
    await chrome.action.setBadgeText({ tabId, text: i % 2 ? '+' : '' }).catch(() => {});
  }
  const armed = await getArmed();
  if (armed && armed.tabId === tabId && armed.mode === 'add') await tabBadge(tabId, 'add');
}
async function declineTab(tabId) {
  const rec = await getRecording();
  if (rec && rec.newTabs && rec.newTabs[tabId]) { rec.newTabs[tabId].declined = true; await chrome.storage.local.set({ recording: rec }); }
  return { ok: true };
}

// Fires only on the armed tab, because every other tab opens the pop-up.
chrome.action.onClicked.addListener(async (tab) => {
  const armed = await getArmed();
  await disarm(tab.id);
  if (!armed || armed.tabId !== tab.id) return;
  if (armed.mode === 'add') {
    const res = await resumeIn(tab.id, true);
    if (!res.covered) await tabBadge(tab.id, 'off');
    return;
  }
  try {
    await startRecording(armed.title, tab.id, armed.guideId, armed.trailId);
  } catch (err) {
    await tabBadge(tab.id, 'off');
    await chrome.storage.local.set({ lastError: { message: err.message, at: Date.now() } });
    await chrome.action.openPopup().catch(() => {});
  }
});

// Keep the GO badge through page loads; forget the arming if the tab closes.
// (Edge resets per-tab icon settings when a page loads, so re-apply them.)
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (!info.status) return;
  const armed = await getArmed();
  if (!armed || armed.tabId !== tabId) return;
  await chrome.action.setPopup({ tabId, popup: '' });
  await tabBadge(tabId, armed.mode === 'add' ? 'add' : 'go');
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const armed = await getArmed();
  if (armed && armed.tabId === tabId) await chrome.storage.local.remove('armed');
});

// ---------- Guide Me (0.23) ----------
// One run at a time: { guideId, tabId, i } in storage, so it survives the
// background worker going to sleep. guide.js is added to the run's tab after
// every page load and asks for the current step.
async function getRun() {
  const { guideRun } = await chrome.storage.local.get('guideRun');
  return guideRun || null;
}
// What guide.js needs for step i (or done / stopped).
async function runStepData(run) {
  if (!run) return { stopped: true };
  const g = await WM.getGuide(run.guideId);
  if (!g || !g.steps.length) { await chrome.storage.local.remove('guideRun'); return { stopped: true }; }
  // 0.23.4: Guide Me already opens the website, so leading "Go to ..." steps are
  // skipped and not counted: step 1 is the first thing to click.
  const first = leadingStarts(g);
  if (run.i >= g.steps.length) return { done: true, title: g.title, i: g.steps.length, total: g.steps.length - first, n: g.steps.length - first, first };
  const s = g.steps[run.i];
  return {
    i: run.i, total: g.steps.length - first, n: run.i - first + 1, first, title: g.title,
    step: { text: s.text, kind: s.kind, url: s.url, fp: s.fp, hl: s.hl, tip: s.tip, image: s.image, miss: !!s.gmMiss },
  };
}
// How many "Go to <site>" steps the guide starts with (never all of them).
function leadingStarts(g) {
  let n = 0;
  while (n < g.steps.length - 1 && g.steps[n].kind === 'start') n++;
  return n;
}
async function injectGuide(tabId) {
  try { await chrome.scripting.executeScript({ target: { tabId }, files: ['guide.js'] }); return true; }
  catch { return false; } // no permission for this site, or a browser page
}
// Started from the dashboard, which already asked for the guide's websites.
async function startGuideMe(guideId) {
  const g = await WM.getGuide(guideId);
  if (!g || !g.steps.length) throw new Error('This guide has no steps.');
  const first = g.steps.find((s) => s.url);
  if (!first) throw new Error('This guide has no website address, so Guide Me does not know where to start.');
  const old = await getRun();
  if (old && old.tabId) await chrome.tabs.sendMessage(old.tabId, { type: 'guide:end' }).catch(() => {});
  const tab = await chrome.tabs.create({ url: first.url, active: true });
  await chrome.storage.local.set({ guideRun: { guideId, tabId: tab.id, i: leadingStarts(g) } });
  return { ok: true };
}
// 0.25: the Guide Me button in a guide file opened in the browser (bridge.js).
// Uses your own copy of the guide if you have it, otherwise saves the file's
// guide here. Starts at once if StepTrail may already use the guide's websites;
// if not, opens the dashboard to ask (only a click there can give that OK).
async function guideFromFile(fileGuide) {
  if (!fileGuide || !Array.isArray(fileGuide.steps) || !fileGuide.steps.length) throw new Error('This file has no steps.');
  let g = fileGuide.id ? await WM.getGuide(fileGuide.id) : null;
  if (!g || g.steps.some((s) => s.fromExport)) {
    // Not yours (or an older copy from a file): keep the file's version.
    g = { ...fileGuide, id: fileGuide.id || WM.uid(), trailId: g ? g.trailId : null };
    g.steps = g.steps.map((s) => ({ ...s, id: WM.uid() }));
    await WM.saveGuide(g);
  }
  const origins = [...new Set(g.steps.map((s) => s.url && WM.sitePattern(s.url)).filter(Boolean))];
  if (!origins.length) throw new Error('this guide has no website address to open.');
  if (await chrome.permissions.contains({ origins })) return startGuideMe(g.id);
  await chrome.tabs.create({ url: chrome.runtime.getURL('editor.html') + '?guideme=' + encodeURIComponent(g.id) });
  return { ok: true, asked: true };
}
async function moveGuide(delta) {
  const run = await getRun();
  if (!run) return { stopped: true };
  const g = await WM.getGuide(run.guideId);
  run.i = Math.max(g ? leadingStarts(g) : 0, Math.min((g ? g.steps.length : 0), run.i + delta));
  await chrome.storage.local.set({ guideRun: run });
  return runStepData(run);
}
// 0.23.1: a click on the guided page opened a new tab, so Guide Me moves there.
// The old tab may still be finishing that click ("next step"), so it is
// remembered as prevTabId and allowed to move the run once.
chrome.tabs.onCreated.addListener(async (tab) => {
  const run = await getRun();
  if (!run || !tab.openerTabId || tab.openerTabId !== run.tabId) return;
  run.prevTabId = run.tabId;
  run.tabId = tab.id;
  await chrome.storage.local.set({ guideRun: run });
  // 0.23.3: close the card left in the old tab so only one card is ever showing.
  setTimeout(() => chrome.tabs.sendMessage(run.prevTabId, { type: 'guide:end' }).catch(() => {}), 1200);
});
// After a tab switch, the new tab could not take Guide Me (a site it wasn't
// allowed on): go back to the old tab so the guide isn't lost.
async function fallBackToPrevTab(run) {
  if (!run.prevTabId) return;
  run.tabId = run.prevTabId; delete run.prevTabId;
  await chrome.storage.local.set({ guideRun: run });
  await injectGuide(run.tabId);
}
// Put Guide Me back on the run's tab after each page load.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  const run = await getRun();
  if (run && run.tabId === tabId && !(await injectGuide(tabId))) await fallBackToPrevTab(run);
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const run = await getRun();
  if (run && run.tabId === tabId) await chrome.storage.local.remove('guideRun');
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case 'guide:start': return startGuideMe(msg.guideId);
      case 'guide:fromFile': return guideFromFile(msg.guide);
      // From guide.js: only the run's own tab may read or move the run.
      case 'guide:get': { const run = await getRun(); return run && sender.tab && sender.tab.id === run.tabId ? runStepData(run) : { stopped: true }; }
      case 'guide:go': {
        const run = await getRun();
        const tabId = sender.tab && sender.tab.id;
        // A move from a step that is no longer current (a repeat) changes nothing.
        if (run && tabId === run.tabId) return typeof msg.from === 'number' && msg.from !== run.i ? runStepData(run) : moveGuide(msg.delta || 0);
        // The tab that opened the new one finishing its click: move the run on,
        // tell the new tab, and let the old tab's card close.
        if (run && tabId && tabId === run.prevTabId && msg.from === run.i) {
          delete run.prevTabId;
          await chrome.storage.local.set({ guideRun: run });
          await moveGuide(msg.delta || 0);
          chrome.tabs.sendMessage(run.tabId, { type: 'guide:refresh' }).catch(() => {});
        }
        return { stopped: true };
      }
      // 0.26: Guide Me couldn't find a step's button (or found it again). The
      // editor shows a note on that step so the guide can be fixed. Saved
      // directly so the guide's "Updated" date doesn't change.
      case 'guide:miss': {
        const run = await getRun();
        if (!run || !sender.tab || (sender.tab.id !== run.tabId && sender.tab.id !== run.prevTabId)) return null;
        const g = await WM.getGuide(run.guideId);
        const st = g && g.steps[msg.from];
        if (!st) return null;
        if (msg.missed) st.gmMiss = Date.now(); else delete st.gmMiss;
        await chrome.storage.local.set({ ['guide:' + g.id]: g });
        return { ok: true };
      }
      case 'guide:stop': {
        // Close the card in any other tab of this run too.
        const run = await getRun();
        await chrome.storage.local.remove('guideRun');
        for (const t of run ? [run.tabId, run.prevTabId] : []) {
          if (t && (!sender.tab || t !== sender.tab.id)) chrome.tabs.sendMessage(t, { type: 'guide:end' }).catch(() => {});
        }
        return { stopped: true };
      }
      case 'start': return { guideId: await startRecording(msg.title, msg.tabId, msg.guideId, msg.trailId) };
      case 'openForRecording': return openForRecording(msg.url, msg.title, msg.guideId, msg.trailId);
      case 'armAdd': return armAdd(msg.tabId);
      case 'pause': return setPaused(msg.paused);
      case 'declineTab': return locked(() => declineTab(msg.tabId));
      case 'resume': return resumeIn(msg.tabId, !!msg.add);
      case 'stop': return { guideId: await stopRecording() };
      case 'click': await onClickStep(msg, sender); return { ok: true };
      default: return null;
    }
  })().then(sendResponse, (err) => sendResponse({ error: (err && err.message) || String(err) }));
  return true; // async response
});

// If the browser closed mid-recording, end that recording cleanly.
chrome.runtime.onStartup.addListener(async () => {
  if (await getRecording()) await stopRecording();
  else await setBadge(false);
});
