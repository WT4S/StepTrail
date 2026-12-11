// StepTrail dashboard: Guides list, Editor and How to tabs.
const $ = (id) => document.getElementById(id);
let guide = null;     // guide open in the Editor tab
let saveTimer = null;

// ---------- Small helpers ----------
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
function button(label, onclick, cls) {
  return el('button', { textContent: label, onclick, className: cls || '' });
}
function showMsg(text, kind = 'ok') {
  $('msg-text').textContent = text;
  $('msg').className = kind;
}
$('msg-x').onclick = () => { $('msg').className = ''; };

function ago(ts) {
  if (!ts) return '';
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.round(hrs / 24);
  if (days < 8) return `${days} day${days > 1 ? 's' : ''} ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function safeFileName(s) {
  return (s || 'walkthrough').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'walkthrough';
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => { await WM.saveGuide(guide); saveTimer = null; }, 400);
}
async function flushSave() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  await WM.saveGuide(guide);
  saveTimer = null;
}

// ---------- Tabs ----------
function showTab(name) {
  document.querySelectorAll('nav .tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + name));
}
document.querySelectorAll('nav .tabs button').forEach((b) => {
  b.onclick = () => {
    if (b.dataset.tab === 'editor' && guide) location.hash = guide.id;
    else if (b.dataset.tab === 'guides') { if (location.hash.length > 1) location.hash = ''; else { showTab('guides'); renderGuides(); } }
    else showTab(b.dataset.tab);
  };
});

// ---------- Settings ----------
async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return settings || { deleteAfterExport: false };
}
$('set-delete-after').onchange = async (e) => {
  const settings = await getSettings();
  settings.deleteAfterExport = e.target.checked;
  await chrome.storage.local.set({ settings });
  showMsg(e.target.checked ? 'Guides will be deleted from this browser after you export them.' : 'Guides will stay in this browser after you export them.', 'info');
};
getSettings().then((s) => { $('set-delete-after').checked = !!s.deleteAfterExport; });

// 0.27: turns the "Message to send" box after exports on or off.
getSettings().then((s) => { $('set-send-draft').checked = !s.sendDraftOff; });
$('set-send-draft').onchange = async (e) => {
  const settings = await getSettings();
  settings.sendDraftOff = !e.target.checked;
  await chrome.storage.local.set({ settings });
};

// 0.20: the name shown on guides you make. Saved as you type; an empty box
// means no name on new guides. Guides keep the name they were made with.
WM.authorName().then((n) => { $('set-author').value = n; });
$('set-author').oninput = async (e) => {
  const settings = await getSettings();
  settings.authorName = e.target.value.trim();
  await chrome.storage.local.set({ settings });
};
// The name for an exported guide: the one it was made with, else today's setting.
async function guideAuthor(g) {
  return typeof g.author === 'string' ? g.author : await WM.authorName();
}

// Optional: access to all websites, so new tabs can be recorded without a click.
const ALL = { origins: ['<all_urls>'] };
async function showAutoTabs() { $('set-auto-tabs').checked = await chrome.permissions.contains(ALL); }
$('set-auto-tabs').onchange = async (e) => {
  if (e.target.checked) {
    let ok = false;
    try { ok = await chrome.permissions.request(ALL); } catch { ok = false; }
    showMsg(ok ? 'New tabs will now be recorded automatically while you record.' : 'Not turned on: the browser\u2019s access request was declined.', ok ? 'ok' : 'info');
  } else {
    await chrome.permissions.remove(ALL);
    showMsg('Turned off. StepTrail no longer has access to all websites; new tabs will ask first again.', 'info');
  }
  showAutoTabs();
};
chrome.permissions.onAdded.addListener(showAutoTabs);
chrome.permissions.onRemoved.addListener(showAutoTabs);
showAutoTabs();

// Before any export, blurs are written into the saved screenshots for good.
async function lockBeforeExport(g) {
  if (await lockBlurs(g)) {
    await WM.saveGuide(g);
    if (guide && guide.id === g.id) { guide = g; renderSteps(); }
  }
}

// "Jump to" buttons on the How to tab scroll to a topic (the page address is
// used for opening guides, so plain #links can't be used here).
document.querySelectorAll('[data-jump]').forEach((b) => {
  b.onclick = () => { setFold($(b.dataset.jump), false); $(b.dataset.jump).scrollIntoView({ behavior: 'smooth', block: 'start' }); };
});

// ---------- Welcome card (0.19) ----------
// Shown on the Guides tab until the user clicks a button on it.
if (!localStorage.getItem('welcomeDone')) $('welcome').hidden = false;
// Hides the welcome card for good.
function doneWelcome() { localStorage.setItem('welcomeDone', '1'); $('welcome').hidden = true; }
$('welcome-start').onclick = () => { doneWelcome(); $('new-btn').click(); };
$('welcome-help').onclick = () => { doneWelcome(); showTab('help'); window.scrollTo(0, 0); };
$('welcome-x').onclick = doneWelcome;

// ---------- Old files reminder (0.19) ----------
// Guides saved into Downloads/StepTrail hold screenshots. If any of them are
// more than 30 days old, suggest tidying them up. Needs "Save downloaded
// guides into folders" (the downloads permission) to look; otherwise silent.
async function checkOldFiles() {
  if (!(await canSortDownloads())) return;
  if (Date.now() < (Number(localStorage.getItem('oldFilesSnooze')) || 0)) return;
  let items = [];
  try { items = await chrome.downloads.search({ filenameRegex: '[\\\\/]StepTrail[\\\\/]', exists: true, state: 'complete' }); } catch { return; }
  // Back up all re-saves files with the same name, so only the newest save of each name counts.
  const newest = new Map();
  for (const d of items) { const t = Date.parse(d.endTime || d.startTime) || 0; if (!newest.has(d.filename) || newest.get(d.filename).t < t) newest.set(d.filename, { d, t }); }
  const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
  const old = [...newest.values()].filter((x) => x.t && x.t < cutoff).map((x) => x.d);
  if (!old.length) return;
  $('old-files-text').textContent = `${old.length} StepTrail file${old.length === 1 ? ' is' : 's are'} more than 30 days old in Downloads/StepTrail. ${old.length === 1 ? 'It contains' : 'They contain'} screenshots, so delete any you no longer need.`;
  $('old-files-show').onclick = () => chrome.downloads.show(old[0].id); // opens the folder in Finder or Explorer
  $('old-files').hidden = false;
}
$('old-files-later').onclick = () => { localStorage.setItem('oldFilesSnooze', String(Date.now() + 30 * 24 * 3600 * 1000)); $('old-files').hidden = true; };
setTimeout(checkOldFiles, 0); // after the rest of this file has loaded

// ---------- Collapsible sections (0.18.8) ----------
// Any heading with data-fold="<id>" folds the element with that id open and
// closed when clicked. Each choice is remembered in this browser.
// Opens (folded = false) or closes (folded = true) one section and remembers it.
function setFold(head, folded) {
  if (!head || !head.dataset.fold) return;
  const body = $(head.dataset.fold);
  head.classList.toggle('folded', folded);
  head.setAttribute('aria-expanded', String(!folded));
  if (body) body.classList.toggle('fold-hidden', folded);
  localStorage.setItem('fold:' + head.dataset.fold, folded ? '1' : '0');
  updateFoldAllLabel();
}
document.querySelectorAll('[data-fold]').forEach((head) => {
  head.tabIndex = 0;              // reachable with the Tab key
  head.setAttribute('role', 'button');
  head.title = 'Click to show or hide this section';
  setFold(head, localStorage.getItem('fold:' + head.dataset.fold) === '1');
  head.addEventListener('click', () => setFold(head, !head.classList.contains('folded')));
  head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); head.click(); } });
});
// "Collapse all" / "Expand all" on the How to tab.
function updateFoldAllLabel() {
  const btn = $('fold-all-help');
  if (!btn) return;
  const heads = [...document.querySelectorAll('#tab-help [data-fold]')];
  btn.textContent = heads.length && heads.every((h) => h.classList.contains('folded')) ? 'Expand all' : 'Collapse all';
}
$('fold-all-help').onclick = () => {
  const heads = [...document.querySelectorAll('#tab-help [data-fold]')];
  const fold = !heads.every((h) => h.classList.contains('folded'));
  heads.forEach((h) => setFold(h, fold));
};
updateFoldAllLabel();

// Version number next to the StepTrail name, so it's easy to tell which copy someone has.
try { $('app-ver').textContent = 'v' + chrome.runtime.getManifest().version; } catch { /* not running as the extension */ }

// ---------- Saving files into folders ----------
// With "Save downloaded guides into folders" on (it needs the optional
// "downloads" permission), files go to Downloads/StepTrail/<trail name>/.
// Otherwise they're downloaded the normal way.
const DL = { permissions: ['downloads'] };
async function canSortDownloads() {
  return chrome.permissions.contains(DL).catch(() => false);
}
function folderName(s) {
  return (s || '').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Unfiled';
}
async function trailFolder(trailId) {
  const t = trailId && (await WM.getTrails()).find((x) => x.id === trailId);
  return folderName(t ? t.name : 'Unfiled');
}
// Returns where the file went, for the message shown afterwards.
// opts.replace: overwrite a file with the same name (used by Back up all, so
// the folders always hold the latest copy) and never ask where to save.
async function saveFile(blob, folder, fileName, opts = {}) {
  const url = URL.createObjectURL(blob);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  if (await canSortDownloads()) {
    try {
      await chrome.downloads.download({ url, filename: `StepTrail/${folder}/${fileName}`, conflictAction: opts.replace ? 'overwrite' : 'uniquify', ...(opts.replace ? { saveAs: false } : {}) });
      return `Downloads/StepTrail/${folder}`;
    } catch (err) { console.warn('[StepTrail] folder download failed', err); }
  }
  el('a', { href: url, download: fileName }).click();
  return 'your Downloads folder';
}
async function showSortDownloads() { $('set-sort-downloads').checked = await canSortDownloads(); }
$('set-sort-downloads').onchange = async (e) => {
  if (e.target.checked) {
    let ok = false;
    try { ok = await chrome.permissions.request(DL); } catch { ok = false; }
    showMsg(ok ? 'Downloaded guides will now be saved in Downloads/StepTrail/, in a folder for each trail.' : 'Not turned on: the browser\u2019s request was declined.', ok ? 'ok' : 'info');
  } else {
    await chrome.permissions.remove(DL);
    showMsg('Turned off. Downloads go straight to your Downloads folder again.', 'info');
  }
  showSortDownloads();
};
showSortDownloads();

// ---------- Export (used by the table and the editor) ----------
// Asks "did you check for private info?" before a guide is downloaded or
// saved as a PDF (0.18.6). Resolves true only if the user says Yes.
// opts.html (0.24): also show the "Include Guide Me" choice, remembered in settings.
function askChecked(g, opts = {}) {
  $('check-gm-row').hidden = !opts.html;
  if (opts.html) getSettings().then((s) => { $('check-gm').checked = s.guideMeInExports !== false; });
  const blurs = g.steps.reduce((n, s) => n + (s.blurs ? s.blurs.length : 0) + (s.lockedBlurs || 0), 0);
  const shots = g.steps.filter((s) => s.image).length;
  $('check-text').textContent = `"${g.title}" has ${shots} screenshot${shots === 1 ? '' : 's'} and ${blurs} blurred area${blurs === 1 ? '' : 's'}. Before you send or print it, make sure none of the screenshots show:`;
  const d = $('check-dialog');
  d.returnValue = '';
  d.showModal();
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
}

async function exportHtml(g, btn) {
  if (!(await askChecked(g, { html: true }))) { showMsg('Export cancelled. Check the screenshots, blur anything private, then export again.', 'info'); return; }
  const guideMe = $('check-gm').checked;
  { const st = await getSettings(); st.guideMeInExports = guideMe; await chrome.storage.local.set({ settings: st }); }
  const label = btn && btn.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Preparing…'; }
  try {
    await lockBeforeExport(g);
    const html = buildGuideHTML(g, await bakeAll(g, { full: true }), await trailInfo(g), await guideAuthor(g), { guideMe });
    const where = await saveFile(new Blob([html], { type: 'text/html' }), await trailFolder(g.trailId), safeFileName(g.title) + '.html');
    if ((await getSettings()).deleteAfterExport) {
      await WM.deleteGuide(g.id);
      showMsg(`Downloaded "${g.title}" and deleted it from this browser. The file you downloaded is now the only copy.`);
      if (guide && guide.id === g.id) location.hash = '';
    } else {
      showMsg(`Saved "${g.title}" to ${where}. Attach the file to an email, or use Save as PDF to share it as a link.`);
    }
    showSendDraft(g, { kind: 'html', guideMe });
  } catch (err) {
    showMsg('Could not export: ' + err.message, 'err');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}
async function exportPdf(g) {
  if (!(await askChecked(g))) { showMsg('Export cancelled. Check the screenshots, blur anything private, then export again.', 'info'); return; }
  await lockBeforeExport(g);
  const del = (await getSettings()).deleteAfterExport;
  chrome.tabs.create({ url: chrome.runtime.getURL('print.html') + (del ? '?del' : '') + '#' + g.id });
  if (del) {
    showMsg(`"${g.title}" opened for saving as PDF and was deleted from this browser. Save the PDF before closing that tab.`, 'info');
    if (guide && guide.id === g.id) location.hash = '';
  }
  showSendDraft(g, { kind: 'pdf' });
}

// ---------- Message to send (0.27) ----------
// After an export, offers a short note (email and text versions) that tells the
// person receiving the guide what it is and how to open it. Nothing is sent:
// the user copies it or opens it in their own email app.

// Builds the email subject, email body and text message for a guide.
// opts.kind is 'html' or 'pdf'; opts.guideMe says if Guide Me data was included.
function sendDraftText(g, author, opts) {
  const n = g.steps.length;
  const steps = `${n} step${n === 1 ? '' : 's'}`;
  const file = opts.kind === 'pdf' ? 'PDF' : 'file';
  // How to open it differs for a web page file and a PDF.
  const open = opts.kind === 'pdf'
    ? 'Open the attached PDF. Each step has a screenshot showing where to click.'
    : 'Open the attached file in Chrome, Edge or any web browser. Each step has a screenshot showing where to click, and you can click a screenshot to see it bigger.';
  const lines = [
    'Hi,',
    '',
    `Here is a step-by-step guide for "${g.title}". It walks you through it in ${steps}, with screenshots.`,
    '',
    open
  ];
  // Only an HTML file can carry Guide Me.
  if (opts.kind === 'html' && opts.guideMe) {
    lines.push('', 'If you have StepTrail, click Guide Me at the top of the guide and it will show you each step on the real website.');
  }
  lines.push('', 'Let me know if you get stuck.', '', 'Thanks,', author || '');
  const sms = `Hi! I'm sending you a step-by-step guide for "${g.title}" (${steps} with screenshots). `
    + `Open the ${file} I sent and follow along. Let me know if you get stuck.`
    + (author ? ` - ${author}` : '');
  return { subject: `How to: ${g.title}`, body: lines.join('\n').trim(), sms };
}

// Shows the Message to send box, unless the user turned it off in it.
async function showSendDraft(g, opts) {
  const st = await getSettings();
  if (st.sendDraftOff) return;
  const t = sendDraftText(g, await guideAuthor(g), opts);
  $('send-subject').value = t.subject;
  $('send-body').value = t.body;
  $('send-sms').value = t.sms;
  $('send-show').checked = true;
  sendTab('email');
  $('send-dialog').showModal();
}

// Switches the box between the email and the text message version.
function sendTab(which) {
  $('send-email-box').hidden = which !== 'email';
  $('send-text-box').hidden = which !== 'text';
  $('send-tab-email').classList.toggle('on', which === 'email');
  $('send-tab-text').classList.toggle('on', which === 'text');
  $('send-mail').hidden = which !== 'email';
}
$('send-tab-email').onclick = () => sendTab('email');
$('send-tab-text').onclick = () => sendTab('text');

// Copies whichever version is showing (for email, just the message; the subject has its own box).
$('send-copy').onclick = async () => {
  const text = $('send-text-box').hidden ? $('send-body').value : $('send-sms').value;
  try { await navigator.clipboard.writeText(text); } catch { (($('send-text-box').hidden) ? $('send-body') : $('send-sms')).select(); document.execCommand('copy'); }
  const b = $('send-copy');
  b.textContent = 'Copied';
  setTimeout(() => { b.textContent = 'Copy'; }, 1500);
};

// Opens a new email in the user's email app with the subject and message filled in.
// The file still has to be attached by hand: a link like this can't attach files.
$('send-mail').onclick = () => {
  const url = 'mailto:?subject=' + encodeURIComponent($('send-subject').value) + '&body=' + encodeURIComponent($('send-body').value);
  // A plain link click hands mailto to the email app without leaving a blank tab.
  const link = document.createElement('a');
  link.href = url;
  link.click();
};

// Remembers "Show this after every export" when the box closes.
$('send-dialog').addEventListener('close', async () => {
  const st = await getSettings();
  st.sendDraftOff = !$('send-show').checked;
  await chrome.storage.local.set({ settings: st });
  $('set-send-draft').checked = !st.sendDraftOff;
});
// ---------- Guide Me (0.23) ----------
// The browser only lets StepTrail onto a website you allow, and only asks while
// you are clicking. So this must run straight from the click, before any wait.
function startGuideMe(g) {
  if (!g || !g.steps || !g.steps.length) { showMsg('This guide has no steps yet.', 'err'); return; }
  const origins = [...new Set(g.steps.map((s) => s.url && WM.sitePattern(s.url)).filter(Boolean))];
  if (!origins.length) { showMsg('Guide Me needs the website address from a recording. This guide only has pasted screenshots.', 'err'); return; }
  chrome.permissions.request({ origins }).then(async (ok) => {
    if (!ok) { showMsg('Guide Me needs your OK to show its steps on ' + origins.map((o) => o.replace(/^https?:\/\/|\/\*$/g, '')).join(', ') + '.', 'info'); return; }
    const res = await chrome.runtime.sendMessage({ type: 'guide:start', guideId: g.id });
    if (res && res.error) showMsg('Could not start Guide Me: ' + res.error, 'err');
  }, (err) => showMsg('Could not start Guide Me: ' + err.message, 'err'));
}
// Guide Me button for a row on the Guides tab. The guide is loaded when the
// mouse goes down, so it is ready by the time the click lands.
function guideMeButton(id) {
  let loaded = null;
  const b = button('Guide Me', (e) => {
    e.stopPropagation();
    if (loaded) { startGuideMe(loaded); return; }
    WM.getGuide(id).then((g) => { loaded = g; showMsg('Press Guide Me once more to start.', 'info'); });
  }, 'small');
  b.addEventListener('pointerdown', () => { WM.getGuide(id).then((g) => { loaded = g; }); });
  b.title = 'Walk through this guide on the real website, one step at a time';
  return b;
}

async function removeGuide(id, title) {
  if (!confirm(`Delete "${title}"? This can't be undone.`)) return false;
  await WM.deleteGuide(id);
  showMsg(`Deleted "${title}".`, 'info');
  return true;
}

// ---------- Guides tab ----------
async function renderGuides() {
  const index = await WM.getIndex();
  const steps = index.reduce((n, g) => n + (g.stepCount || 0), 0);
  const blurs = index.reduce((n, g) => n + (g.blurCount || 0), 0);
  const latest = [...index].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];

  $('guide-pill').textContent = index.length;
  $('sub-head').innerHTML = '';
  $('sub-head').append(el('b', { textContent: `${index.length} guide${index.length === 1 ? '' : 's'}` }), ' · saved in this browser');

  const tile = (k, v, h) => el('div', { className: 'tile' },
    el('div', { className: 'k', textContent: k }),
    el('div', { className: 'v', textContent: v }),
    el('div', { className: 'h', textContent: h }));
  $('tiles').replaceChildren(
    tile('Guides', index.length, 'ready to send'),
    tile('Total steps', steps, index.length ? `about ${Math.round(steps / index.length)} per guide` : 'record one to start'),
    tile('Private spots blurred', blurs, 'scrambled in every export'),
    tile('Last updated', latest ? ago(latest.updatedAt || latest.createdAt) : '—', latest ? latest.title : ''),
  );

  const trails = await WM.getTrails();
  const trailById = Object.fromEntries(trails.map((t) => [t.id, t]));
  // A guide whose trail was deleted counts as Unfiled.
  const trailOf = (g) => (g.trailId && trailById[g.trailId] ? g.trailId : '');
  if (currentTrail && currentTrail !== 'unfiled' && !trailById[currentTrail]) currentTrail = null;
  if (currentTrail === 'unfiled' && !index.some((g) => !trailOf(g))) currentTrail = null;
  renderTrails(index, trails, trailOf);

  const q = $('search').value.trim().toLowerCase();
  const inView = index.filter((g) => currentTrail == null || (currentTrail === 'unfiled' ? !trailOf(g) : trailOf(g) === currentTrail));
  const shown = inView.filter((g) => !q || g.title.toLowerCase().includes(q) || (g.site || '').includes(q));
  $('list-title').textContent = currentTrail == null ? 'All guides' : currentTrail === 'unfiled' ? 'Unfiled guides' : trailById[currentTrail].name;
  $('guide-count').textContent = q ? `${shown.length} of ${inView.length}` : `${inView.length}`;
  $('no-guides').hidden = inView.length > 0;
  $('no-guides').innerHTML = index.length ? 'No guides in this trail yet. Drag one here from <b>All guides</b>, or start a <b>New recording</b> while this trail is open.' : 'No guides yet. Click <b>New recording</b> to make your first one.';

  $('guide-rows').replaceChildren(...shown.map((g) => {
    const open = () => { location.hash = g.id; };
    const stop = (fn) => (e) => { e.stopPropagation(); fn(e); };
    // Move between trails from the row's own menu.
    const pick = el('select', { className: 'trail-pick', title: 'Move to a trail', onclick: (e) => e.stopPropagation() },
      el('option', { value: '', textContent: 'Unfiled' }),
      ...trails.map((t) => el('option', { value: t.id, textContent: t.name })));
    pick.value = trailOf(g);
    pick.onchange = async () => {
      await WM.setGuideTrail(g.id, pick.value || null);
      showMsg(pick.value ? `Moved "${g.title}" to ${trailById[pick.value].name}.` : `"${g.title}" is now unfiled.`, 'info');
    };
    const tr = el('tr', { className: 'clickable', onclick: open, draggable: true },
      el('td', {}, el('div', { className: 'gt', textContent: g.title })),
      el('td', {}, trailOf(g) ? el('span', { className: 'trail-dot', style: `background:${trailById[trailOf(g)].color || '#C9A227'}` }) : '', pick),
      el('td', {}, el('span', { className: 'site', textContent: g.site || '—' })),
      el('td', { className: 'num', textContent: g.stepCount }),
      el('td', { className: 'num' }, g.blurCount ? el('span', { className: 'blur-badge', textContent: g.blurCount }) : '0'),
      el('td', { className: 'sub', textContent: ago(g.updatedAt || g.createdAt) }),
      el('td', { className: 'actions' },
        button('Edit', stop(open), 'small'),
        guideMeButton(g.id),
        button('HTML', stop(async (e) => exportHtml(await WM.getGuide(g.id), e.target)), 'small'),
        button('PDF', stop(async () => exportPdf(await WM.getGuide(g.id))), 'small'),
        button('Delete', stop(async () => { if (await removeGuide(g.id, g.title)) renderGuides(); }), 'small danger'),
      ));
    tr.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-steptrail-guide', g.id); e.dataTransfer.effectAllowed = 'move'; document.body.classList.add('dragging-guide');
      if (!$('trails').querySelector('[data-id="unfiled"]') && makeUnfiledCard) $('trails').append(makeUnfiledCard());
    });
    tr.addEventListener('dragend', () => {
      document.body.classList.remove('dragging-guide');
      setTimeout(() => $('trails').querySelectorAll('.trail.temp').forEach((x) => x.remove()), 300);
    });
    return tr;
  }));
}
$('search').oninput = renderGuides;

// ---------- Trails (folders) ----------
// Preset colors (brand gold first), plus any custom color from the picker.
const TRAIL_COLORS = ['#C9A227', '#E0B84C', '#8A5A00', '#C2577A', '#E79BB4', '#B3261E', '#E07B39', '#1E7B45', '#5FA777', '#2A8C8C', '#3B5B7A', '#5B7FD6', '#7A4FB5', '#6B6B6B', '#111111'];
let currentTrail = null; // null = all guides, 'unfiled', or a trail id
let makeUnfiledCard = null;

function renderTrails(index, trails, trailOf) {
  const count = (id) => index.filter((g) => (id === 'unfiled' ? !trailOf(g) : trailOf(g) === id)).length;
  const card = (id, name, n, color, sub, editable) => {
    const c = el('div', { className: 'trail' + ((currentTrail ?? null) === id ? ' on' : ''), style: `--tc:${color}` },
      el('div', { className: 'trail-icon' }),
      el('div', { className: 'trail-body' },
        el('div', { className: 'trail-name', textContent: name }),
        el('div', { className: 'trail-sub', textContent: `${n} guide${n === 1 ? '' : 's'}${sub ? ' · ' + sub : ''}` })));
    c.setAttribute('data-id', id || 'all');
    c.onclick = () => { currentTrail = id; renderGuides(); };
    if (editable) c.append(button('Edit', (e) => { e.stopPropagation(); openTrailDialog(trails.find((t) => t.id === id)); }, 'small trail-edit'));
    // Drop a guide row here to move it into this trail.
    if (id !== null) {
      c.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('application/x-steptrail-guide')) { e.preventDefault(); c.classList.add('drop'); } });
      c.addEventListener('dragleave', () => c.classList.remove('drop'));
      c.addEventListener('drop', async (e) => {
        e.preventDefault(); c.classList.remove('drop');
        const gid = e.dataTransfer.getData('application/x-steptrail-guide');
        if (!gid) return;
        await WM.setGuideTrail(gid, id === 'unfiled' ? null : id);
        showMsg(id === 'unfiled' ? 'Guide moved to Unfiled.' : `Guide moved to ${name}.`, 'info');
      });
    }
    return c;
  };
  $('trails').replaceChildren(
    card(null, 'All guides', index.length, '#111111', '', false),
    ...trails.map((t) => card(t.id, t.name, count(t.id), t.color || '#C9A227', (t.sites || []).length ? 'auto: ' + t.sites.join(', ') : '', true)),
    // Unfiled only shows when it has guides in it (or while it's open).
    ...(count('unfiled') || currentTrail === 'unfiled' ? [card('unfiled', 'Unfiled', count('unfiled'), '#BDBDBD', '', false)] : []));
  // While a guide is being dragged, a hidden Unfiled card appears so it can be dropped there.
  makeUnfiledCard = () => { const c = card('unfiled', 'Unfiled', 0, '#BDBDBD', '', false); c.classList.add('temp'); return c; };
}

let editingTrail = null;
let trailColor = TRAIL_COLORS[0];
function openTrailDialog(trail) {
  editingTrail = trail || null;
  $('trail-head').textContent = trail ? 'Edit trail' : 'New trail';
  $('trail-name').value = trail ? trail.name : '';
  $('trail-sites').value = trail ? (trail.sites || []).join('\n') : '';
  $('trail-sweep').checked = true;
  trailColor = trail ? trail.color || TRAIL_COLORS[0] : TRAIL_COLORS[0];
  const drawSwatches = () => {
    const presets = TRAIL_COLORS.map((c) => {
      const b = el('button', { type: 'button', className: 'swatch' + (c.toLowerCase() === trailColor.toLowerCase() ? ' on' : ''), style: `background:${c}`, title: c });
      b.onclick = () => { trailColor = c; drawSwatches(); };
      return b;
    });
    // Any color: the system color picker, or type a hex code like #4A90E2.
    const isCustom = !TRAIL_COLORS.some((c) => c.toLowerCase() === trailColor.toLowerCase());
    const picker = el('input', { type: 'color', value: trailColor, title: 'Pick any color', className: 'swatch-picker' + (isCustom ? ' on' : '') });
    picker.oninput = () => { trailColor = picker.value; hex.value = picker.value.toUpperCase(); preview(); };
    picker.onchange = drawSwatches;
    const hex = el('input', { type: 'text', value: trailColor.toUpperCase(), className: 'hex', maxLength: 7, placeholder: '#4A90E2', 'aria-label': 'Hex color code' });
    hex.oninput = () => {
      let v = hex.value.trim(); if (v && v[0] !== '#') v = '#' + v;
      if (/^#[0-9a-f]{6}$/i.test(v)) { trailColor = v; picker.value = v; preview(); }
    };
    hex.onchange = drawSwatches;
    hex.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); hex.onchange(); } });
    const sample = el('div', { className: 'trail trail-preview', style: `--tc:${trailColor}` }, el('div', { className: 'trail-icon' }),
      el('div', { className: 'trail-body' }, el('div', { className: 'trail-name', textContent: $('trail-name').value.trim() || 'Trail preview' }), el('div', { className: 'trail-sub', textContent: 'how it will look' })));
    function preview() { sample.style.setProperty('--tc', trailColor); }
    $('trail-name').oninput = () => { sample.querySelector('.trail-name').textContent = $('trail-name').value.trim() || 'Trail preview'; };
    $('trail-colors').replaceChildren(
      el('div', { className: 'swatch-grid' }, ...presets),
      el('div', { className: 'custom-color' }, el('span', { className: 'sub', textContent: 'Custom:' }), picker, hex),
      sample);
  };
  drawSwatches();
  // Editing shows a Delete button; deleting a trail keeps its guides (they become Unfiled).
  let del = $('trail-delete');
  if (trail && !del) {
    del = el('button', { type: 'button', id: 'trail-delete', className: 'danger', textContent: 'Delete trail' });
    $('trail-dialog').querySelector('.dialog-actions').prepend(del);
  }
  if (del) {
    del.hidden = !trail;
    del.onclick = async () => {
      if (!confirm(`Delete the trail "${trail.name}"? Its guides are kept and become Unfiled.`)) return;
      await WM.saveTrails((await WM.getTrails()).filter((t) => t.id !== trail.id));
      $('trail-dialog').close('cancel');
      if (currentTrail === trail.id) currentTrail = null;
      showMsg(`Deleted the trail "${trail.name}". Its guides are now Unfiled.`, 'info');
      renderGuides();
    };
  }
  $('trail-dialog').showModal();
  $('trail-name').focus();
}
$('new-trail').onclick = () => openTrailDialog(null);
$('trail-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('trail-dialog').close('go'); } });
$('trail-dialog').addEventListener('close', async () => {
  if ($('trail-dialog').returnValue !== 'go') return;
  const name = $('trail-name').value.trim();
  if (!name) { showMsg('Give the trail a name, then try again.', 'err'); return; }
  const sites = $('trail-sites').value.split(/[\n,]+/).map((x) => x.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')).filter(Boolean);
  const trails = await WM.getTrails();
  let t = editingTrail && trails.find((x) => x.id === editingTrail.id);
  if (t) Object.assign(t, { name, sites, color: trailColor });
  else { t = { id: WM.uid(), name, sites, color: trailColor, createdAt: Date.now() }; trails.push(t); }
  await WM.saveTrails(trails);
  // Sweep: unfiled guides from these websites move in now.
  let moved = 0;
  if ($('trail-sweep').checked && sites.length) {
    const known = new Set(trails.map((x) => x.id));
    for (const g of await WM.getIndex()) {
      if (g.trailId && known.has(g.trailId)) continue;
      const full = await WM.getGuide(g.id);
      const url = full && (full.steps.find((st) => st.url) || {}).url;
      if (url && (await WM.trailForUrl(url)) === t.id) { full.trailId = t.id; await WM.saveGuide(full); moved++; }
    }
  }
  currentTrail = t.id;
  showMsg(`Saved the trail "${name}".${moved ? ` Moved ${moved} unfiled guide${moved === 1 ? '' : 's'} into it.` : ''}${sites.length ? ' New guides from its websites will go here automatically.' : ''}`);
  renderGuides();
});

// ---------- Editor tab ----------
async function openGuide(id) {
  await flushSave();
  guide = id ? await WM.getGuide(id) : null;
  undoStack = [];
  $('editor-tab').disabled = !guide;
  if (!guide) { showTab('guides'); renderGuides(); return; }
  $('g-title').value = guide.title;
  $('g-intro').value = guide.intro || '';
  renderSteps();
  showTab('editor');
  window.scrollTo(0, 0);
}

function renderSteps() {
  // Remember each screenshot's size before redrawing, so the new cards are
  // the right height straight away and the page doesn't jump while they load.
  const sizes = new Map();
  $('steps').querySelectorAll(':scope > li.step').forEach((li) => {
    const c = li.querySelector('.shot canvas');
    if (c && li.dataset.id) sizes.set(li.dataset.id, [c.width, c.height]);
  });
  $('steps').replaceChildren(...(guide.steps.length ? [] : [shotDropBox()]),
    ...guide.steps.map((s, i) => stepCard(s, i)),
    el('li', { className: 'add-end' }, button('+ Add a note step at the end', () => addNote(guide.steps.length), 'small')));
  $('steps').querySelectorAll(':scope > li.step').forEach((li) => {
    const c = li.querySelector('.shot canvas');
    const wh = sizes.get(li.dataset.id);
    if (c && wh) { c.width = wh[0]; c.height = wh[1]; }
  });
  $('undo').disabled = !undoStack.length;
  renderNav();
}

// ---------- Undo ----------
// Snapshots of the step list taken before each change (text typing has the
// browser's own undo). Screenshots are shared, not copied, so this is cheap.
// Set by "Apply to all steps" so the clicked button can show a check after redrawing.
let hlAppliedFlash = null;

// Folded highlight controls: a class on <body> hides them on every step.
// The choice is remembered in this browser between visits.
document.body.classList.toggle('hl-collapsed', localStorage.getItem('hlCollapsed') === '1');
// Fold or unfold the highlight controls on all steps and remember the choice.
function toggleHlControls() {
  const folded = document.body.classList.toggle('hl-collapsed');
  localStorage.setItem('hlCollapsed', folded ? '1' : '0');
}
let undoStack = [];
function snapshot() {
  return guide.steps.map((s) => ({ ...s, blurs: [...(s.blurs || [])], hl: s.hl ? { ...s.hl } : null, tip: s.tip ? { ...s.tip } : undefined, zoomBox: s.zoomBox ? { ...s.zoomBox } : undefined }));
}
function pushUndo() {
  undoStack.push(snapshot());
  if (undoStack.length > 40) undoStack.shift();
  $('undo').disabled = false;
}
function undo() {
  if (!undoStack.length) return;
  guide.steps = undoStack.pop();
  scheduleSave();
  renderSteps();
  showMsg('Undone.', 'info');
}
$('undo').onclick = undo;
document.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || e.shiftKey) return;
  if (!guide || !$('tab-editor').classList.contains('on')) return;
  if (e.target.closest('input, textarea, [contenteditable]')) return; // let the box undo its own typing
  e.preventDefault();
  undo();
});

function addNote(at) {
  pushUndo();
  guide.steps.splice(at, 0, { id: WM.uid(), kind: 'note', text: 'Note: ', blurs: [] });
  scheduleSave();
  renderSteps();
  const ta = $('steps').children[at].querySelector('textarea');
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}

// ---------- Paste or add screen captures (0.18) ----------
// Cmd/Ctrl+V with a screen capture on the clipboard adds it as a new step in
// the open guide, or starts a new guide when you're on the Guides tab.
// The "Add screenshot" buttons do the same with image files from the computer.

// Turns an image file (or clipboard image) into a step. The picture is saved
// as a JPEG like recorded screenshots, and very large ones are scaled down.
async function imageToStep(blob) {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 2560 / bmp.width); // keep files a sensible size
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#FFFFFF'; // transparent parts of a PNG become white, not black
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return { id: WM.uid(), kind: 'pasted', text: '', image: c.toDataURL('image/jpeg', 0.9), hl: null, blurs: [] };
}

// Pulls the image files out of a paste or a file picker; skips anything else.
function imageFiles(list) {
  return [...(list || [])].filter((f) => f && f.type && f.type.startsWith('image/'));
}

// Adds images to the open guide as new steps, starting at position "at".
async function addImageSteps(files, at) {
  const steps = [];
  for (const f of files) {
    try { steps.push(await imageToStep(f)); } catch { /* not a readable image: skip it */ }
  }
  if (!steps.length) { showMsg('That picture could not be read. Try copying it again.', 'info'); return; }
  pushUndo();
  guide.steps.splice(at, 0, ...steps);
  scheduleSave();
  renderSteps();
  // Scroll to the first new step and put the cursor in its text box.
  const li = $('steps').children[at];
  if (li) {
    li.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const ta = li.querySelector('textarea');
    if (ta) ta.focus({ preventScroll: true });
  }
  showMsg((steps.length === 1 ? 'Screenshot added as step ' + (at + 1) : steps.length + ' screenshots added') + '. Type what to do, then drag on the picture to add a highlight or blur.', 'ok');
}

// Starts a new guide from images (Guides tab). It goes into the trail you're
// looking at, if any, then opens in the editor.
async function guideFromImages(files) {
  const steps = [];
  for (const f of files) {
    try { steps.push(await imageToStep(f)); } catch { /* skip unreadable images */ }
  }
  if (!steps.length) { showMsg('That picture could not be read. Try copying it again.', 'info'); return; }
  const trailId = currentTrail && currentTrail !== 'unfiled' ? currentTrail : null;
  const g = await WM.newGuide('Untitled guide', trailId);
  g.steps = steps;
  await WM.saveGuide(g);
  location.hash = g.id; // opens it in the editor
  showMsg('New guide started from your screenshot. Give it a name, then type what to do on each step.', 'ok');
}

// Cmd/Ctrl+V anywhere on the Editor or Guides tab. Text pastes are left alone.
document.addEventListener('paste', (e) => {
  const files = imageFiles([...(e.clipboardData ? e.clipboardData.items : [])].filter((it) => it.kind === 'file').map((it) => it.getAsFile()));
  if (!files.length) return;
  if (document.querySelector('dialog[open]')) return;
  if (guide && $('tab-editor').classList.contains('on')) {
    e.preventDefault();
    // Pasting while working on a step puts the picture right after that step.
    const li = e.target.closest && e.target.closest('#steps > li.step');
    const at = li ? [...$('steps').children].indexOf(li) + 1 : guide.steps.length;
    addImageSteps(files, at);
  } else if ($('tab-guides').classList.contains('on')) {
    e.preventDefault();
    guideFromImages(files);
  }
});

// "Add screenshot" button in the editor: pick image files, added at the end.
$('add-shot').onclick = () => $('add-shot-file').click();
$('add-shot-file').onchange = (e) => {
  const files = imageFiles(e.target.files);
  e.target.value = ''; // so the same file can be picked again later
  if (files.length && guide) addImageSteps(files, guide.steps.length);
};
// "New guide from screenshots" button on the Guides tab: opens an empty guide
// with a box to paste, drop or choose screenshots (0.19.2).
$('shots-guide').onclick = async () => {
  const trailId = currentTrail && currentTrail !== 'unfiled' ? currentTrail : null;
  const g = await WM.newGuide('Untitled guide', trailId);
  location.hash = g.id; // opens it in the editor
};

// The box shown in a guide with no steps yet. Paste (Cmd/Ctrl+V) works
// anywhere on the page; this box also takes dropped files and has a button
// that opens the file picker.
function shotDropBox() {
  const box = el('li', { className: 'shot-drop' },
    el('div', { className: 'shot-drop-big', textContent: 'Paste a screenshot here' }),
    el('div', { className: 'shot-drop-sub', textContent: 'Copy a screen capture and press Cmd/Ctrl+V, or drag picture files onto this box.' }),
    button('Choose files', () => $('add-shot-file').click(), 'small'));
  box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('over'); });
  box.addEventListener('dragleave', () => box.classList.remove('over'));
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    box.classList.remove('over');
    const files = imageFiles(e.dataTransfer && e.dataTransfer.files);
    if (files.length) addImageSteps(files, 0);
  });
  return box;
}

// ---------- Step list beside the editor (0.18.1) ----------
// A small clickable list of every step (number, thumbnail, first words).
// Click one to jump to it. The step on screen is marked as you scroll.
// It can be folded away; the choice is remembered in this browser.
document.body.classList.toggle('nav-collapsed', localStorage.getItem('navCollapsed') === '1');
$('nav-toggle').onclick = () => {
  const folded = document.body.classList.toggle('nav-collapsed');
  localStorage.setItem('navCollapsed', folded ? '1' : '0');
};

// Short label for a step in the list: its text, or a stand-in when empty.
function navLabel(step) {
  const t = (step.text || '').replace(/\*\*/g, '').trim();
  return t || (step.kind === 'note' ? 'Note' : 'No text yet');
}

// Index of the step being dragged in the list, or null.
let navDragFrom = null;
// Builds the list from guide.steps. Called from renderSteps().
function renderNav() {
  $('nav-count').textContent = guide.steps.length;
  $('nav-list').replaceChildren(...guide.steps.map((s, i) => {
    const thumb = s.image ? el('img', { src: s.image, alt: '', draggable: false }) : el('span', { className: 'nav-note', textContent: 'Aa' });
    const item = el('button', { type: 'button', className: 'nav-item', title: 'Click to go to step ' + (i + 1) + ', or drag to move it' },
      el('span', { className: 'nav-num', textContent: i + 1 }), thumb, el('span', { className: 'nav-text', textContent: navLabel(s) }));
    item.onclick = () => goToStep(i);
    const li = el('li', { draggable: true }, item);
    // Drag a step in the list to reorder the guide (0.18.3).
    li.addEventListener('dragstart', (e) => {
      navDragFrom = i; li.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i));
    });
    li.addEventListener('dragend', () => {
      navDragFrom = null; li.classList.remove('dragging');
      $('nav-list').querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    });
    li.addEventListener('dragover', (e) => {
      if (navDragFrom == null) return;
      e.preventDefault();
      const r = li.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2; // top half = before, bottom half = after
      li.classList.toggle('drop-after', after);
      li.classList.toggle('drop-before', !after);
    });
    li.addEventListener('dragleave', () => li.classList.remove('drop-before', 'drop-after'));
    li.addEventListener('drop', (e) => {
      if (navDragFrom == null) return;
      e.preventDefault();
      const to = li.classList.contains('drop-after') ? i + 1 : i;
      const from = navDragFrom;
      navDragFrom = null;
      moveTo(from, to);
      // Flash the moved step in the list too, where it landed.
      const landed = $('nav-list').children[to > from ? to - 1 : to];
      if (landed && from !== to && from + 1 !== to) flashStep(landed.firstChild);
    });
    return li;
  }));
  watchCurrentStep();
}

// Keeps one list label in step with its text box while typing.
function updateNavText(i) {
  const item = $('nav-list').children[i];
  if (item) item.querySelector('.nav-text').textContent = navLabel(guide.steps[i]);
}

// Scrolls a step card to the top of the screen and flashes it.
function goToStep(i) {
  const li = $('steps').children[i];
  if (!li) return;
  li.scrollIntoView({ behavior: 'smooth', block: 'start' });
  flashStep(li);
}

// Brief gold outline so you can see which card just moved or was picked.
function flashStep(li) {
  li.classList.remove('flash');
  void li.offsetWidth; // restart the animation if it is already running
  li.classList.add('flash');
}

// Index of the step card nearest the top of the screen (same rule as the list).
function currentStepIndex() {
  let cur = 0;
  [...$('steps').querySelectorAll(':scope > li.step')].forEach((c, i) => { if (c.getBoundingClientRect().top < window.innerHeight * 0.4) cur = i; });
  return cur;
}
// K = next step, J = previous step, while the Editor is open and you're not typing.
document.addEventListener('keydown', (e) => {
  if (!guide || !$('tab-editor').classList.contains('on')) return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable], dialog')) return;
  const k = e.key.toLowerCase();
  if (k !== 'j' && k !== 'k') return;
  e.preventDefault();
  const i = Math.max(0, Math.min(guide.steps.length - 1, currentStepIndex() + (k === 'k' ? 1 : -1)));
  goToStep(i);
});

// Marks the list item for the step on screen (the last card whose top has
// passed 40% of the window), and keeps that item visible in a long list.
function watchCurrentStep() {
  if (!guide || !$('tab-editor').classList.contains('on')) return;
  const cards = [...$('steps').querySelectorAll(':scope > li.step')];
  let cur = 0;
  cards.forEach((c, i) => { if (c.getBoundingClientRect().top < window.innerHeight * 0.4) cur = i; });
  const list = $('nav-list');
  [...list.children].forEach((li, i) => {
    const on = i === cur;
    li.firstChild.classList.toggle('on', on);
    if (!on) return;
    // Scroll only the list (not the page) so the marked item shows.
    const top = li.offsetTop - list.offsetTop, bottom = top + li.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  });
}
// Check at most once per frame while the page scrolls.
let navTick = false;
window.addEventListener('scroll', () => {
  if (navTick) return;
  navTick = true;
  requestAnimationFrame(() => { navTick = false; watchCurrentStep(); });
}, { passive: true });

// ---------- Drag and drop ----------
let dragFrom = null;
function moveTo(from, to) {
  if (from === to || from + 1 === to) return;
  pushUndo();
  const [st] = guide.steps.splice(from, 1);
  guide.steps.splice(to > from ? to - 1 : to, 0, st);
  scheduleSave();
  renderSteps();
  flashStep($('steps').children[to > from ? to - 1 : to]); // show where it landed
}

function stepCard(step, i) {
  const li = el('li', { className: 'step' + (step.kind === 'note' ? ' note' : '') });
  li.dataset.id = step.id; // lets renderSteps() keep screenshot sizes between redraws
  const handle = el('span', { className: 'drag', title: 'Drag to move this step', textContent: '⋮⋮', draggable: true });
  handle.addEventListener('dragstart', (e) => {
    dragFrom = i; li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i));
    e.dataTransfer.setDragImage(li, 20, 20);
  });
  handle.addEventListener('dragend', () => { dragFrom = null; li.classList.remove('dragging'); document.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after')); });
  li.addEventListener('dragover', (e) => {
    if (dragFrom == null) return;
    e.preventDefault();
    const r = li.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    li.classList.toggle('drop-after', after);
    li.classList.toggle('drop-before', !after);
  });
  li.addEventListener('dragleave', () => li.classList.remove('drop-before', 'drop-after'));
  li.addEventListener('drop', (e) => {
    if (dragFrom == null) return;
    e.preventDefault();
    const r = li.getBoundingClientRect();
    const to = e.clientY > r.top + r.height / 2 ? i + 1 : i;
    const from = dragFrom; dragFrom = null;
    moveTo(from, to);
  });

  const ta = el('textarea', { className: 'step-text', rows: 1, value: step.text, placeholder: 'Type what to do in this step' });
  ta.oninput = () => { step.text = ta.value; scheduleSave(); updateNavText(i); };
  li.append(el('div', { className: 'step-head' }, handle, ta));
  // Web address: only the starting step shows one, and only the site name
  // (long sign-in links were cluttering every step). Hover for the full link.
  if (step.url && step.kind === 'start') li.append(el('div', { className: 'url', textContent: WM.hostOf(step.url) || step.url, title: step.url }));

  // Tip or warning box under the step text.
  if (step.tip) {
    const kind = el('select', { className: 'tip-kind' },
      el('option', { value: 'tip', textContent: 'Tip' }), el('option', { value: 'warn', textContent: 'Watch out' }));
    kind.value = step.tip.kind || 'tip';
    kind.onchange = () => { step.tip.kind = kind.value; box.classList.toggle('warn', kind.value === 'warn'); scheduleSave(); };
    const tt = el('textarea', { rows: 1, value: step.tip.text || '', placeholder: 'e.g. Use the email you registered with, not your work email' });
    tt.oninput = () => { step.tip.text = tt.value; scheduleSave(); };
    const box = el('div', { className: 'tip-edit' + (step.tip.kind === 'warn' ? ' warn' : '') }, kind, tt,
      button('×', () => { pushUndo(); delete step.tip; scheduleSave(); renderSteps(); }, 'small tip-x'));
    li.append(box);
  }

  const canvas = el('canvas');
  const shot = el('div', { className: 'shot' }, canvas);
  const redraw = (draft) => (step.image ? renderStep(step, canvas, { draft, showZoom: true, handles: !mode && !!step.hl, number: guide.steps.indexOf(step) + 1 }) : null);

  let mode = null; // 'blur' | 'highlight' | 'zoom' | null
  const blurBtn = button('Blur area', () => setMode(mode === 'blur' ? null : 'blur'), 'small');
  const hlBtn = button(step.hl ? 'Redraw highlight' : 'Add highlight', () => setMode(mode === 'highlight' ? null : 'highlight'), 'small');
  const zoomBtn = button(step.zoom ? 'Zoomed in ✓' : 'Zoom in', () => {
    pushUndo();
    if (step.zoom) { step.zoom = false; delete step.zoomBox; setMode(null); }
    else {
      step.zoom = true;
      if (!step.hl) { setMode('zoom'); showMsg('Drag a box over the part of the screenshot to zoom in on.', 'info'); }
    }
    zoomBtn.textContent = step.zoom ? 'Zoomed in ✓' : 'Zoom in';
    zoomBtn.classList.toggle('on', !!step.zoom);
    redraw(); scheduleSave();
  }, 'small' + (step.zoom ? ' on' : ''));
  function setMode(m) {
    mode = m;
    blurBtn.classList.toggle('on', m === 'blur');
    hlBtn.classList.toggle('on', m === 'highlight');
    shot.classList.toggle('drawing', !!m);
    redraw(); // the move/resize squares only show when no tool is on
  }

  // Step buttons (0.19): the everyday ones stay in view; the rest sit in a
  // "More" menu so the row fits on one line, even on a laptop screen.
  const tools = el('div', { className: 'step-tools' });
  if (step.image) tools.append(blurBtn, hlBtn, zoomBtn);
  if (!step.tip) tools.append(button('Add tip', () => { pushUndo(); step.tip = { kind: 'tip', text: '' }; scheduleSave(); renderSteps(); $('steps').children[i].querySelector('.tip-edit textarea').focus(); }, 'small'));
  const menuItems = [];
  if (step.image) {
    menuItems.push(['Undo blur', () => { if (!step.blurs.length) return; pushUndo(); step.blurs.pop(); redraw(); scheduleSave(); }]);
    if (step.hl) menuItems.push(['No highlight', () => { pushUndo(); step.hl = null; scheduleSave(); renderSteps(); }]);
  }
  menuItems.push(['Add note below', () => addNote(i + 1)], ['Duplicate', () => duplicateStep(i)],
    ['Delete step', () => {
      pushUndo();
      guide.steps.splice(i, 1); scheduleSave(); renderSteps();
      showMsg('Step deleted. Press Undo (or Cmd/Ctrl+Z) to bring it back.', 'info');
    }, 'danger']);
  tools.append(el('span', { className: 'spacer' }),
    button('↑', () => move(i, -1), 'small'),
    button('↓', () => move(i, 1), 'small'),
    moreMenu(menuItems));
  li.append(tools);
  // 0.26: Guide Me couldn't find this step's button the last time it ran.
  if (step.gmMiss) {
    const when = new Date(step.gmMiss).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    li.append(el('div', { className: 'gm-miss' },
      el('span', { textContent: `Guide Me couldn't find this button on ${when}, so it showed the screenshot instead. The page may have changed: record this step again (Record more steps), or reword it so the button's name is in "quotes".` }),
      button('Dismiss', () => { delete step.gmMiss; scheduleSave(); renderSteps(); }, 'small')));
  }

  // Highlight look: color, thickness, shape. Drag the box itself to move it,
  // or its corner and side squares to resize it.
  if (step.image && step.hl) {
    const st = step.hlStyle || {};
    const color = el('input', { type: 'color', value: st.color || '#C9A227', title: 'Highlight color', className: 'hl-color' });
    const width = el('select', { title: 'Line thickness' },
      el('option', { value: 'thin', textContent: 'Thin' }), el('option', { value: 'medium', textContent: 'Medium' }), el('option', { value: 'thick', textContent: 'Thick' }));
    width.value = st.width || 'medium';
    const shape = el('select', { title: 'Shape' },
      el('option', { value: 'box', textContent: 'Box' }), el('option', { value: 'oval', textContent: 'Oval' }));
    shape.value = st.shape || 'box';
    // 0.20: numbered gold dot, the box, or both (default).
    const mark = el('select', { title: 'Click marker' },
      el('option', { value: 'both', textContent: 'Dot + box' }), el('option', { value: 'dot', textContent: 'Dot only' }), el('option', { value: 'box', textContent: 'Box only' }));
    mark.value = st.mark || 'both';
    // Checkbox: gray out everything outside the box (off by default).
    const dim = el('input', { type: 'checkbox', checked: !!st.dim });
    const dimLabel = el('label', { className: 'hl-dim', title: 'Darken the rest of the screenshot so the box stands out' }, dim, document.createTextNode('Gray out background'));
    const look = () => ({ color: color.value, width: width.value, shape: shape.value, dim: dim.checked, mark: mark.value });
    const apply = () => { step.hlStyle = look(); redraw(); scheduleSave(); };
    color.addEventListener('pointerdown', pushUndo, { once: true });
    color.oninput = apply;
    width.onchange = () => { pushUndo(); apply(); };
    shape.onchange = () => { pushUndo(); apply(); };
    mark.onchange = () => { pushUndo(); apply(); };
    dim.onchange = () => { pushUndo(); apply(); };
    const all = button('Apply to all steps', () => {
      pushUndo();
      const chosen = look();
      let count = 0;
      for (const o of guide.steps) if (o.image) { o.hlStyle = { ...chosen }; count++; }
      // Remember which button was clicked so it can show a check after the steps are redrawn.
      hlAppliedFlash = { step, count };
      scheduleSave(); renderSteps();
      showMsg('Every step’s highlight now uses this look. Press Undo (or Cmd/Ctrl+Z) to go back.', 'info');
    }, 'small hl-all');
    all.title = 'Use this color, thickness, shape, marker and background setting on every step';
    // Just clicked: show "Applied to all N steps" with a check for 2.5 seconds.
    if (hlAppliedFlash && hlAppliedFlash.step === step) {
      const n = hlAppliedFlash.count;
      hlAppliedFlash = null;
      all.textContent = '✓ Applied to all ' + n + (n === 1 ? ' step' : ' steps');
      all.classList.add('done');
      setTimeout(() => { all.textContent = 'Apply to all steps'; all.classList.remove('done'); }, 2500);
    }
    // One tidy row: the controls sit in a single bordered group, with the
    // "apply to all" button beside it. The how-to-drag hint is the row's tooltip.
    const group = el('div', { className: 'hl-group' }, color, width, shape, mark, dimLabel);
    // "Highlight" label is a toggle that folds the controls away on every step.
    // A small dot shows the current color while folded.
    const dot = el('span', { className: 'hl-dot' });
    dot.style.background = color.value;
    color.addEventListener('input', () => { dot.style.background = color.value; });
    const toggle = el('button', { className: 'hl-label', type: 'button', title: 'Show or hide the highlight controls' },
      el('span', { className: 'hl-arrow', textContent: '\u25BE' }), document.createTextNode(' Highlight'), dot);
    toggle.onclick = toggleHlControls;
    li.append(el('div', { className: 'hl-style', title: 'Drag the box to move it, or a white square to resize it.' },
      toggle, group, all));
  }

  if (step.image) {
    li.append(shot);
    redraw();
    // Drag to draw a box, stored as fractions of the image size.
    let start = null;
    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
    };
    const boxFrom = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
    // Move or resize the highlight when no drawing tool is on.
    let grab = null; // { kind: 'move' | handle index, from: point, orig: box }
    const tol = () => 10 / canvas.getBoundingClientRect().width; // about 10 screen pixels
    function hitTest(p) {
      const hl = step.hl;
      if (!hl) return null;
      const t = tol(), ty = t * (canvas.width / canvas.height);
      const hs = highlightHandles(hl);
      for (let k = 0; k < hs.length; k++) if (Math.abs(p.x - hs[k][0]) < t && Math.abs(p.y - hs[k][1]) < ty) return k;
      if (p.x > hl.x && p.x < hl.x + hl.w && p.y > hl.y && p.y < hl.y + hl.h) return 'move';
      return null;
    }
    const CURSORS = ['nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize'];
    canvas.addEventListener('pointerdown', (e) => {
      if (!mode) {
        const p = pos(e), hit = hitTest(p);
        if (hit == null) return;
        pushUndo();
        grab = { kind: hit, from: p, orig: { ...step.hl } };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      start = pos(e);
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = pos(e);
      if (grab) {
        const o = grab.orig, dx = p.x - grab.from.x, dy = p.y - grab.from.y;
        let { x, y, w, h } = o;
        if (grab.kind === 'move') {
          x = Math.min(1 - w, Math.max(0, x + dx)); y = Math.min(1 - h, Math.max(0, y + dy));
        } else {
          const k = grab.kind;
          let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
          if ([0, 6, 7].includes(k)) x1 += dx;
          if ([2, 3, 4].includes(k)) x2 += dx;
          if ([0, 1, 2].includes(k)) y1 += dy;
          if ([4, 5, 6].includes(k)) y2 += dy;
          x = Math.max(0, Math.min(x1, x2)); y = Math.max(0, Math.min(y1, y2));
          w = Math.min(1, Math.max(x1, x2)) - x; h = Math.min(1, Math.max(y1, y2)) - y;
          w = Math.max(w, 0.01); h = Math.max(h, 0.01);
        }
        step.hl = { x, y, w, h };
        redraw();
        return;
      }
      if (start) { redraw({ ...boxFrom(start, p), mode }); return; }
      if (!mode) { const hit = hitTest(p); canvas.style.cursor = hit == null ? '' : hit === 'move' ? 'move' : CURSORS[hit]; }
    });
    canvas.addEventListener('pointerup', (e) => {
      if (grab) { grab = null; scheduleSave(); redraw(); return; }
      if (!start) return;
      const box = boxFrom(start, pos(e));
      start = null;
      const hadHl = !!step.hl;
      if (box.w > 0.005 && box.h > 0.005) {
        pushUndo();
        if (mode === 'blur') step.blurs.push(box);
        else if (mode === 'zoom') { step.zoom = true; step.zoomBox = box; }
        else step.hl = box;
        scheduleSave();
      }
      if (mode === 'highlight' || mode === 'zoom') setMode(null);
      if (!hadHl && step.hl) { renderSteps(); return; } // show the highlight style controls
      redraw();
    });
  }
  return li;
}

// Builds a "More" button with a small drop-down menu.
// items: [label, onClick, extraClass?]. Clicking anywhere else closes it.
function moreMenu(items) {
  const menu = el('div', { className: 'more-menu', hidden: true });
  for (const [label, fn, cls] of items) {
    menu.append(button(label, () => { menu.hidden = true; fn(); }, 'more-item' + (cls ? ' ' + cls : '')));
  }
  const btn = button('More \u25BE', (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    document.querySelectorAll('.more-menu').forEach((m) => { m.hidden = true; }); // only one open at a time
    menu.hidden = !open;
  }, 'small');
  btn.title = 'More actions for this step';
  return el('span', { className: 'more-wrap' }, btn, menu);
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.more-wrap')) document.querySelectorAll('.more-menu').forEach((m) => { m.hidden = true; });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.more-menu').forEach((m) => { m.hidden = true; }); });

// Puts a copy of step i (picture, text, highlight, blurs, tip) right after it.
// The original stays where it is on screen and the copy flashes below it.
function duplicateStep(i) {
  const before = $('steps').children[i].getBoundingClientRect().top;
  pushUndo();
  const copy = structuredClone(guide.steps[i]); // the screenshot text is shared, not re-encoded
  copy.id = WM.uid();
  if (copy.kind === 'start') copy.kind = 'copy'; // only one step shows the starting link
  guide.steps.splice(i + 1, 0, copy);
  scheduleSave();
  renderSteps();
  window.scrollBy(0, $('steps').children[i].getBoundingClientRect().top - before);
  flashStep($('steps').children[i + 1]);
  showMsg(`Step ${i + 1} duplicated as step ${i + 2}. Press Undo (or Cmd/Ctrl+Z) to remove the copy.`, 'info');
}

function move(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= guide.steps.length) return;
  // Where the card sits on screen now, so it can stay put after the move.
  const before = $('steps').children[i].getBoundingClientRect().top;
  pushUndo();
  [guide.steps[i], guide.steps[j]] = [guide.steps[j], guide.steps[i]];
  scheduleSave();
  renderSteps();
  // Scroll so the moved card is in the same spot (its arrows stay under the
  // mouse for another click) and the neighbor swaps around it.
  const li = $('steps').children[j];
  window.scrollBy(0, li.getBoundingClientRect().top - before);
  flashStep(li);
}

$('zoom-all').onclick = () => {
  const on = !guide.steps.every((s) => !s.image || !s.hl || s.zoom);
  pushUndo();
  for (const s of guide.steps) if (s.image && (s.hl || s.zoomBox)) { s.zoom = on; if (!on) delete s.zoomBox; }
  scheduleSave(); renderSteps();
  showMsg(on ? 'Every step with a highlight is now zoomed in on it. Turn it off per step with "Zoomed in ✓".' : 'Zoom turned off on every step.', 'info');
};

$('g-title').oninput = (e) => { guide.title = e.target.value; scheduleSave(); };
$('g-intro').oninput = (e) => { guide.intro = e.target.value; scheduleSave(); };
$('export-html').onclick = async (e) => { await flushSave(); exportHtml(guide, e.target); };
$('guide-me').onclick = () => { const g = guide; flushSave().catch(() => {}); startGuideMe(g); };
$('export-pdf').onclick = async () => { await flushSave(); exportPdf(guide); };
$('delete-guide').onclick = async () => { if (await removeGuide(guide.id, guide.title)) location.hash = ''; };

// ---------- New recording ----------
// The same box is used for "Record more steps" on an open guide; then the
// steps go to the end of that guide instead of a new one.
let addingTo = null;
function openNewDialog(target) {
  addingTo = target || null;
  const last = target && [...target.steps].reverse().find((st) => st.url);
  $('new-head').textContent = target ? 'Record more steps' : 'New recording';
  $('new-adding').hidden = !target;
  $('new-adding').textContent = target ? `New steps go to the end of "${target.title}".` : '';
  $('new-title-label').style.display = target ? 'none' : '';
  $('new-title').style.display = target ? 'none' : '';
  $('new-go').textContent = 'Open site';
  $('new-url').value = last ? last.url : '';
  $('new-title').value = '';
  $('new-trail-label').style.display = target ? 'none' : '';
  $('new-trail-pick').style.display = target ? 'none' : '';
  WM.getTrails().then((trails) => {
    $('new-trail-pick').replaceChildren(
      el('option', { value: 'auto', textContent: 'Automatic (by website)' }),
      el('option', { value: '', textContent: 'Unfiled' }),
      ...trails.map((t) => el('option', { value: t.id, textContent: t.name })));
    // Recording while a trail is open files the new guide there.
    $('new-trail-pick').value = currentTrail && currentTrail !== 'unfiled' ? currentTrail : currentTrail === 'unfiled' ? '' : 'auto';
  });
  $('new-dialog').showModal();
  if (target) $('new-url').select();
}
$('new-btn').onclick = () => openNewDialog(null);
$('more-steps').onclick = async () => { await flushSave(); openNewDialog(guide); };
// Pressing Enter in either box counts as "Open site" (not Cancel).
for (const box of [$('new-url'), $('new-title')]) {
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('new-dialog').close('go'); }
  });
}
$('new-dialog').addEventListener('close', async () => {
  if ($('new-dialog').returnValue !== 'go') return;
  let url = $('new-url').value.trim();
  if (!url) { showMsg('Type the website to start on, then try again.', 'err'); return; }
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  if (!WM.sitePattern(url)) { showMsg('That doesn\'t look like a website address. Try something like permits.example.gov', 'err'); return; }
  // The browser only lets StepTrail see a tab after you click its icon there,
  // so the site opens with the icon showing GO: one click starts recording.
  await chrome.runtime.sendMessage({ type: 'openForRecording', url, title: $('new-title').value.trim(), guideId: addingTo ? addingTo.id : null, trailId: $('new-trail-pick').value });
  showMsg(addingTo
    ? `Opened in a new tab. Click the StepTrail icon there (it shows GO) or press Option+Shift+K, and new steps go to the end of "${addingTo.title}".`
    : 'Opened in a new tab. Click the StepTrail icon there (it shows GO) or press Option+Shift+K to start recording.', 'info');
});

// ---------- Combining guides ----------
// Steps are copied (with new ids), so the original guides are never changed.
function copySteps(steps) {
  return JSON.parse(JSON.stringify(steps)).map((st) => ({ ...st, id: WM.uid() }));
}

let picked = [];
// Second page of the dialog (0.19.3): the picked guides, loaded, and the ids
// of the steps left unticked. combineStage is 'guides' or 'steps'.
let combineParts = [];
let combineSkip = new Set();
let combineStage = 'guides';
// Switches the dialog between "pick guides" and "pick screenshots".
function setCombineStage(stage) {
  combineStage = stage;
  $('combine-list').hidden = stage !== 'guides';
  $('combine-steps').hidden = stage !== 'steps';
  $('combine-back').hidden = stage !== 'steps';
  $('combine-sub').textContent = stage === 'guides'
    ? 'Tick the guides to combine, in the order they should appear. Next you can pick which screenshots to keep from each one. The originals stay as they are.'
    : 'Untick any screenshots you don\'t want. They stay in the original guide. After combining, drag steps in the Steps list to change their order.';
  updateCombineGo();
}
// Sets the main button's label and whether it can be clicked.
function updateCombineGo() {
  if (combineStage === 'guides') {
    $('combine-go').textContent = 'Next: choose screenshots';
    $('combine-go').disabled = picked.length < 2;
  } else {
    const n = combineParts.reduce((t, g) => t + g.steps.filter((s) => !combineSkip.has(s.id)).length, 0);
    $('combine-go').textContent = `Combine ${n} step${n === 1 ? '' : 's'}`;
    $('combine-go').disabled = n === 0;
  }
}
// Draws each picked guide with a tickable thumbnail for every step.
function drawCombineSteps() {
  $('combine-steps').replaceChildren(...combineParts.map((g, gi) => {
    const kept = g.steps.filter((s) => !combineSkip.has(s.id)).length;
    const all = button('All', () => { g.steps.forEach((s) => combineSkip.delete(s.id)); drawCombineSteps(); }, 'small');
    const none = button('None', () => { g.steps.forEach((s) => combineSkip.add(s.id)); drawCombineSteps(); }, 'small');
    all.type = 'button'; none.type = 'button';
    const tiles = g.steps.map((s, i) => {
      const on = !combineSkip.has(s.id);
      const box = el('input', { type: 'checkbox', checked: on });
      box.onchange = () => { if (box.checked) combineSkip.delete(s.id); else combineSkip.add(s.id); drawCombineSteps(); };
      const thumb = s.image ? el('img', { src: s.image, alt: '' }) : el('span', { className: 'cs-note', textContent: 'Note' });
      return el('label', { className: 'cs-tile' + (on ? ' on' : ''), title: navLabel(s) }, box, thumb,
        el('span', { className: 'cs-cap', textContent: (i + 1) + '. ' + navLabel(s) }));
    });
    return el('div', { className: 'cs-guide' },
      el('div', { className: 'cs-head' }, el('span', { className: 'pick-n cs-n', textContent: String(gi + 1) }),
        el('b', { textContent: g.title }), el('span', { className: 'sub', textContent: `${kept} of ${g.steps.length} kept` }),
        el('span', { className: 'spacer' }), all, none),
      el('div', { className: 'cs-grid' }, ...tiles));
  }));
  updateCombineGo();
}

$('combine-btn').onclick = async () => {
  const index = await WM.getIndex();
  if (index.length < 2) { showMsg('You need at least two guides to combine.', 'info'); return; }
  picked = [];
  combineParts = [];
  combineSkip = new Set();
  $('combine-title').value = '';
  const draw = () => {
    $('combine-list').replaceChildren(...index.map((g) => {
      const n = picked.indexOf(g.id);
      const box = el('input', { type: 'checkbox', checked: n >= 0 });
      box.onchange = () => {
        if (box.checked) picked.push(g.id); else picked = picked.filter((id) => id !== g.id);
        draw();
      };
      return el('label', { className: 'pick' + (n >= 0 ? ' on' : '') }, box,
        el('span', { className: 'pick-n', textContent: n >= 0 ? String(n + 1) : '' }),
        el('span', { className: 'pick-t', textContent: g.title }),
        el('span', { className: 'sub', textContent: `${g.stepCount} steps` }));
    }));
    updateCombineGo();
    $('combine-title').placeholder = picked.length ? picked.map((id) => index.find((g) => g.id === id).title).join(' + ') : 'e.g. Full enrollment walkthrough';
  };
  draw();
  setCombineStage('guides');
  $('combine-dialog').showModal();
};
// Main button: on the first page it loads the picked guides and shows their
// screenshots instead of closing the dialog.
$('combine-go').addEventListener('click', async (e) => {
  if (combineStage !== 'guides') return; // second page: let it close with "go"
  e.preventDefault();
  if (picked.length < 2) return;
  combineParts = [];
  for (const id of picked) { const g = await WM.getGuide(id); if (g) combineParts.push(g); }
  combineSkip = new Set();
  drawCombineSteps();
  setCombineStage('steps');
});
$('combine-back').onclick = () => setCombineStage('guides');
$('combine-title').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); if (!$('combine-go').disabled) $('combine-go').click(); }
});
$('combine-dialog').addEventListener('close', async () => {
  if ($('combine-dialog').returnValue !== 'go' || combineStage !== 'steps') return;
  const parts = combineParts;
  const title = $('combine-title').value.trim() || parts.map((g) => g.title).join(' + ');
  const combined = await WM.newGuide(title, parts[0] && parts[0].trailId);
  combined.intro = parts.map((g) => g.intro).filter(Boolean).join('\n\n');
  combined.steps = parts.flatMap((g) => copySteps(g.steps.filter((s) => !combineSkip.has(s.id))));
  if (!combined.steps.length) return;
  await WM.saveGuide(combined);
  showMsg(`Made "${title}" from ${parts.length} guides (${combined.steps.length} steps). The originals are unchanged.`);
  location.hash = combined.id;
});

$('add-from').onclick = async () => {
  await flushSave();
  const others = (await WM.getIndex()).filter((g) => g.id !== guide.id);
  if (!others.length) { showMsg('There are no other guides to copy steps from yet.', 'info'); return; }
  $('addfrom-select').replaceChildren(...others.map((g) => el('option', { value: g.id, textContent: `${g.title} (${g.stepCount} steps)` })));
  await loadAddFrom();
  $('addfrom-dialog').showModal();
};
// The guide picked in the dialog, loaded, and the ids of its unticked steps (0.19.4).
let addFromGuide = null;
let addFromSkip = new Set();
// Loads the picked guide and shows its screenshots, all ticked.
async function loadAddFrom() {
  addFromGuide = await WM.getGuide($('addfrom-select').value);
  addFromSkip = new Set();
  drawAddFrom();
}
$('addfrom-select').addEventListener('change', loadAddFrom);
// Draws a tickable thumbnail for every step of the picked guide.
function drawAddFrom() {
  const steps = addFromGuide ? addFromGuide.steps : [];
  const all = button('All', () => { addFromSkip = new Set(); drawAddFrom(); }, 'small');
  const none = button('None', () => { addFromSkip = new Set(steps.map((s) => s.id)); drawAddFrom(); }, 'small');
  all.type = 'button'; none.type = 'button';
  const n = steps.filter((s) => !addFromSkip.has(s.id)).length;
  $('addfrom-steps').replaceChildren(
    el('div', { className: 'cs-head' }, el('span', { className: 'sub', textContent: `${n} of ${steps.length} ticked` }), el('span', { className: 'spacer' }), all, none),
    el('div', { className: 'cs-grid' }, ...steps.map((s, i) => {
      const on = !addFromSkip.has(s.id);
      const box = el('input', { type: 'checkbox', checked: on });
      box.onchange = () => { if (box.checked) addFromSkip.delete(s.id); else addFromSkip.add(s.id); drawAddFrom(); };
      const thumb = s.image ? el('img', { src: s.image, alt: '' }) : el('span', { className: 'cs-note', textContent: 'Note' });
      return el('label', { className: 'cs-tile' + (on ? ' on' : ''), title: navLabel(s) }, box, thumb,
        el('span', { className: 'cs-cap', textContent: (i + 1) + '. ' + navLabel(s) }));
    })));
  $('addfrom-go').textContent = `Add ${n} step${n === 1 ? '' : 's'}`;
  $('addfrom-go').disabled = n === 0;
}
$('addfrom-dialog').addEventListener('close', async () => {
  if ($('addfrom-dialog').returnValue !== 'go') return;
  const from = addFromGuide;
  if (!from || !guide) return;
  const added = copySteps(from.steps.filter((s) => !addFromSkip.has(s.id)));
  if (!added.length) return;
  pushUndo();
  guide.steps.push(...added);
  await WM.saveGuide(guide);
  renderSteps();
  showMsg(`Added ${added.length} step${added.length === 1 ? '' : 's'} from "${from.title}" to the end of this guide.`);
  $('steps').lastElementChild && $('steps').children[guide.steps.length - added.length].scrollIntoView({ behavior: 'smooth', block: 'start' });
});

// ---------- Back up, share and load guides ----------
// A .steptrail file holds whole guides (steps, screenshots, notes) so they
// can be moved to another computer or edited by someone on your team. Blurs are made
// permanent first, so the file never holds what's under a blur.
async function downloadGuides(guides, name, folder = 'Backups') {
  for (const g of guides) if (await lockBlurs(g)) await WM.saveGuide(g);
  const allTrails = await WM.getTrails();
  const used = new Set(guides.map((g) => g.trailId).filter(Boolean));
  const data = { app: 'StepTrail', format: 1, savedAt: new Date().toISOString(), trails: allTrails.filter((t) => used.has(t.id)), guides };
  return saveFile(new Blob([JSON.stringify(data)], { type: 'application/json' }), 'Backups', name + '.steptrail');
}
// Back up all (0.18.2): saves every guide as a PDF into Downloads/StepTrail/,
// in a folder named after its trail (Unfiled for the rest). Running it again
// replaces the old PDFs with fresh ones.
$('backup-btn').onclick = async () => {
  const btn = $('backup-btn');
  // Folders need the "manage downloads" permission. Ask right away, while the
  // click still counts, then turn on the matching Privacy setting.
  let ok = await canSortDownloads();
  if (!ok) {
    try { ok = await chrome.permissions.request(DL); } catch { ok = false; }
    showSortDownloads();
  }
  if (!ok) { showMsg('To save PDFs into trail folders, StepTrail needs your OK to manage downloads. Click Back up all again and choose Allow.', 'info'); return; }
  const index = await WM.getIndex();
  if (!index.length) { showMsg('There are no guides to back up yet.', 'info'); return; }
  await flushSave();
  const label = btn.textContent;
  btn.disabled = true;
  let done = 0;
  try {
    for (const entry of index) {
      btn.textContent = `Backing up ${done + 1} of ${index.length}\u2026`;
      const g = await WM.getGuide(entry.id);
      if (!g) continue;
      if (await lockBlurs(g)) await WM.saveGuide(g); // blurs are permanent in exports
      const pdf = await buildGuidePdf(g, await bakeAll(g), await trailInfo(g), await guideAuthor(g));
      await saveFile(pdf, await trailFolder(g.trailId), safeFileName(g.title) + '.pdf', { replace: true });
      done++;
    }
    // One restore file in StepTrail/Backups (replaced each time) so Load guides
    // can bring every guide back after a reinstall. PDFs can't be loaded back.
    const all = [];
    for (const entry of index) { const g = await WM.getGuide(entry.id); if (g) all.push(g); }
    const used = new Set(all.map((g) => g.trailId).filter(Boolean));
    const data = { app: 'StepTrail', format: 1, savedAt: new Date().toISOString(), trails: (await WM.getTrails()).filter((t) => used.has(t.id)), guides: all };
    await saveFile(new Blob([JSON.stringify(data)], { type: 'application/json' }), 'Backups', 'StepTrail restore file.steptrail', { replace: true });
    if (guide) { guide = await WM.getGuide(guide.id) || guide; renderSteps(); }
    showMsg(`Backed up ${done} guide${done === 1 ? '' : 's'} as PDFs in Downloads/StepTrail/, one folder per trail. The Backups folder holds a restore file for Load guides.`);
  } catch (err) {
    showMsg(`Backup stopped after ${done} guide${done === 1 ? '' : 's'}: ${err.message}`, 'err');
  } finally {
    btn.disabled = false; btn.textContent = label;
  }
};
$('save-copy').onclick = async () => {
  await flushSave();
  // The copy goes to a teammate with every screenshot, so ask first (0.19).
  if (!(await askChecked(guide))) { showMsg('Not saved. Check the screenshots, blur anything private, then try again.', 'info'); return; }
  await downloadGuides([guide], safeFileName(guide.title), await trailFolder(guide.trailId));
  if (guide) { guide = await WM.getGuide(guide.id); renderSteps(); }
  showMsg('Saved an editable copy. Send it to a teammate; they open StepTrail, click Load guides on the Guides tab, and can edit it there.');
};
// Reads an exported HTML guide (0.24): the steps from its Guide Me data, and
// each step's screenshot from the page (highlights are already drawn in).
function guideFromHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const node = doc.getElementById('steptrail-data');
  let data = null;
  try { data = JSON.parse(node ? node.textContent : ''); } catch { data = null; }
  if (!data || data.app !== 'StepTrail' || data.kind !== 'guide-me' || !Array.isArray(data.steps)) return null;
  const steps = data.steps.map((st, i) => {
    const img = doc.querySelector(`#step-${i + 1} img`);
    const src = img && /^data:image\//.test(img.getAttribute('src') || '') ? img.getAttribute('src') : null;
    return {
      id: WM.uid(), text: String(st.text || ''), kind: st.kind || 'click', url: st.url || undefined,
      tip: st.tip && st.tip.text ? { text: String(st.tip.text), kind: st.tip.kind === 'warn' ? 'warn' : 'tip' } : undefined,
      fp: st.fp && typeof st.fp === 'object' ? st.fp : undefined,
      image: src, hl: null, blurs: [], fromExport: true,
    };
  });
  return {
    id: WM.uid(), title: String(data.title || 'Loaded guide'), author: String(data.author || ''),
    createdAt: Number(data.createdAt) || Date.now(), intro: String(data.intro || ''), trailId: null, steps,
  };
}

$('load-btn').onclick = () => $('load-file').click();

// 0.25: opened from a guide file's Guide Me button when StepTrail still needs
// your OK for that guide's websites. Your click on "Allow and start" gives it.
(async () => {
  const id = new URLSearchParams(location.search).get('guideme');
  if (!id) return;
  history.replaceState(null, '', location.pathname + location.hash);
  const g = await WM.getGuide(id);
  if (!g) return;
  const sites = [...new Set(g.steps.map((s) => s.url && WM.hostOf(s.url)).filter(Boolean))];
  $('gm-ask-text').textContent = `"${g.title}" will open ${sites.join(', ')} and point at each button. Your browser will ask once to let StepTrail show its steps on ${sites.length === 1 ? 'that site' : 'those sites'}.`;
  $('gm-ask-go').onclick = (e) => { e.preventDefault(); $('gm-ask-dialog').close(); startGuideMe(g); };
  $('gm-ask-dialog').showModal();
})();
$('load-file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data;
  const text = await file.text();
  // 0.24: an exported HTML guide with Guide Me data becomes a guide here.
  if (/^\s*</.test(text)) {
    const g = guideFromHtml(text);
    if (!g) { showMsg('That HTML file has no Guide Me steps. Ask for it to be exported again with "Include Guide Me" ticked.', 'err'); return; }
    await WM.saveGuide(g);
    showMsg(`Loaded "${g.title}". Press Guide Me on it to be walked through the website.`);
    renderGuides();
    return;
  }
  try { data = JSON.parse(text); } catch { data = null; }
  if (!data || data.app !== 'StepTrail' || !Array.isArray(data.guides)) { showMsg('That file isn’t a StepTrail backup or guide copy.', 'err'); return; }
  const have = new Set((await WM.getIndex()).map((g) => g.id));
  // Trails in the file are matched to yours by name, or added.
  const trails = await WM.getTrails();
  const trailMap = {};
  for (const t of data.trails || []) {
    let mine = trails.find((x) => x.name.toLowerCase() === String(t.name || '').toLowerCase());
    if (!mine) { mine = { ...t, id: trails.some((x) => x.id === t.id) ? WM.uid() : t.id }; trails.push(mine); }
    trailMap[t.id] = mine.id;
  }
  await WM.saveTrails(trails);
  let n = 0;
  for (const g of data.guides) {
    if (!g || !Array.isArray(g.steps)) continue;
    const copy = { ...g, id: have.has(g.id) ? WM.uid() : (g.id || WM.uid()), title: g.title || 'Loaded guide', trailId: trailMap[g.trailId] || null };
    if (have.has(g.id)) copy.title += ' (loaded copy)';
    copy.steps = copy.steps.map((st) => ({ blurs: [], ...st, id: st.id || WM.uid() }));
    await WM.saveGuide(copy);
    n++;
  }
  showMsg(`Loaded ${n} guide${n === 1 ? '' : 's'}.`);
  renderGuides();
};

// ---------- Owner-only: share the download page ----------
// owner.json exists only in the owner's own StepTrail folder. It is never put
// in the Trailhead zip or on GitHub, so this button shows only for the owner.
fetch(chrome.runtime.getURL('owner.json')).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((owner) => {
  if (!owner || !owner.shareUrl) return;
  $('share-btn').hidden = false;
  $('share-btn').onclick = () => { $('share-url').value = owner.shareUrl; $('share-dialog').showModal(); $('share-url').select(); };
  $('share-open').onclick = () => chrome.tabs.create({ url: owner.shareUrl });
  $('share-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(owner.shareUrl); } catch { $('share-url').select(); document.execCommand('copy'); }
    $('share-copy').textContent = 'Copied ✓';
    setTimeout(() => { $('share-copy').textContent = 'Copy link'; }, 1600);
  };
});

// ---------- Live updates ----------
chrome.storage.onChanged.addListener((changes) => {
  if (changes.guideIndex || changes.trails) renderGuides();
  if (guide && changes['guide:' + guide.id] && !saveTimer) {
    const fresh = changes['guide:' + guide.id].newValue;
    if (fresh && fresh.steps.length !== guide.steps.length) { guide = fresh; renderSteps(); }
  }
});

window.addEventListener('hashchange', () => openGuide(location.hash.slice(1)));
renderGuides();
openGuide(location.hash.slice(1));
