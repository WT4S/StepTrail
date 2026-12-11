const $ = (id) => document.getElementById(id);
function showError(text) { $('error').hidden = false; $('error').textContent = text; }

// Opening this pop-up gives the extension access to the tab you're on
// (and only that tab), so during a recording it picks the tab up right away,
// for example after the task moved to another website.
let resumed = false;
// Opened by StepTrail itself to ask about a new tab (see maybeAsk in background.js).
const askMode = new URLSearchParams(location.search).has('ask');
async function refresh() {
  const { recording, lastError } = await chrome.storage.local.get(['recording', 'lastError']);
  if (askMode) {
    if (!recording) { window.close(); return; }
    $('idle').hidden = true; $('active').hidden = true; $('ask').hidden = false; $('library').hidden = true;
    const g = await WM.getGuide(recording.guideId);
    $('ask-guide').textContent = g ? `"${g.title}"` : 'a guide';
    return;
  }
  $('error').hidden = !lastError;
  if (lastError) $('error').textContent = lastError.message;
  $('idle').hidden = !!recording;
  $('active').hidden = !recording;
  if (recording) {
    const g = await WM.getGuide(recording.guideId);
    $('count').textContent = g ? g.steps.length : 0;
    $('pause').textContent = recording.paused ? '● Resume recording' : '❚❚ Pause';
    $('rec-label').textContent = recording.paused ? 'Paused: clicks aren\u2019t recorded.' : 'Recording…';
    $('rec-dot').classList.toggle('paused', !!recording.paused);
    if (!resumed) {
      resumed = true;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const res = await chrome.runtime.sendMessage({ type: 'resume', tabId: tab && tab.id });
      $('site-note').hidden = false;
      $('site-note').className = res && res.covered ? 'notice ok' : 'notice';
      $('site-note').textContent = res && res.covered
        ? `Recording on ${WM.hostOf(tab.url) || 'this page'}.`
        : 'This page can’t be recorded (browser pages and the dashboard are skipped).';
    }
  }
}

function showTabState(res, tab) {
  $('site-note').hidden = false;
  $('add-tab').hidden = true;
  if (res && res.covered) {
    $('site-note').className = 'notice ok';
    $('site-note').textContent = `Recording this tab (${WM.hostOf(tab.url) || 'this page'}).`;
  } else if (res && res.otherTab && !res.blocked) {
    $('site-note').className = 'notice';
    $('site-note').textContent = 'Paused: this tab isn\u2019t part of the recording, so nothing here is captured. Switch back to the recorded tab to keep going.';
    $('add-tab').hidden = false;
  } else {
    $('site-note').className = 'notice';
    $('site-note').textContent = 'This page can\u2019t be recorded (browser pages and the dashboard are skipped).';
  }
}

$('add-tab').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const res = await chrome.runtime.sendMessage({ type: 'resume', tabId: tab && tab.id, add: true });
  showTabState(res, tab);
};

function openEditor(guideId) {
  const url = chrome.runtime.getURL('editor.html') + (guideId ? '#' + guideId : '');
  chrome.tabs.create({ url });
  window.close();
}

$('start').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const res = await chrome.runtime.sendMessage({ type: 'start', title: $('title').value.trim(), tabId: tab && tab.id, guideId: $('target').value || null, trailId: $('trail').value });
  if (res && res.error) { showError(res.error); return; }
  window.close();
};
$('stop').onclick = async () => {
  const res = await chrome.runtime.sendMessage({ type: 'stop' });
  openEditor(res && res.guideId);
};
$('library').onclick = () => openEditor();
// Enter in the guide name box starts recording, same as the button.
$('title').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('start').click(); } });

// A guide name typed in the dashboard's New recording box.
chrome.storage.local.get('draftTitle').then(({ draftTitle }) => { if (draftTitle && !$('title').value) $('title').value = draftTitle; });
$('start').addEventListener('click', () => chrome.storage.local.remove('draftTitle'));

chrome.storage.onChanged.addListener(refresh);
refresh();

$('ask-yes').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.runtime.sendMessage({ type: 'armAdd', tabId: tab && tab.id });
  window.close();
};
$('ask-no').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.runtime.sendMessage({ type: 'declineTab', tabId: tab && tab.id });
  window.close();
};
// The green + is only visible if StepTrail is pinned to the toolbar.
if (askMode && chrome.action.getUserSettings) {
  chrome.action.getUserSettings().then((st) => { if (st && st.isOnToolbar === false) $('ask-pin').hidden = false; }).catch(() => {});
}

// "Save the steps to": a new guide, or the end of an existing one.
WM.getIndex().then((index) => {
  for (const g of index) $('target').append(Object.assign(document.createElement('option'), { value: g.id, textContent: `End of "${g.title}"` }));
});
WM.getTrails().then((trails) => {
  for (const t of trails) $('trail').append(Object.assign(document.createElement('option'), { value: t.id, textContent: t.name }));
});
$('target').onchange = () => {
  const adding = !!$('target').value;
  $('trail-row').hidden = adding;
  $('title').disabled = adding;
  $('title').placeholder = adding ? 'Adding to an existing guide' : 'e.g. How to submit a leave request';
  $('start').textContent = adding ? '● Record more steps' : '● Start recording';
};

$('pause').onclick = async () => {
  const { recording } = await chrome.storage.local.get('recording');
  await chrome.runtime.sendMessage({ type: 'pause', paused: !(recording && recording.paused) });
};

// 0.26: Guide Me for guides made on the website you're on.
(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const bare = (h) => String(h || '').toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '');
  const here = bare(WM.hostOf(tab && tab.url));
  if (!here) return;
  const mine = (await WM.getIndex()).filter((g) => bare(g.site) === here).slice(0, 5);
  if (!mine.length) return;
  $('gm-box').hidden = false;
  for (const entry of mine) {
    const b = Object.assign(document.createElement('button'), { className: 'secondary gm-item', textContent: '\u25B6 ' + entry.title });
    b.onclick = async () => {
      const g = await WM.getGuide(entry.id);
      if (!g) return;
      const origins = [...new Set(g.steps.map((st) => st.url && WM.sitePattern(st.url)).filter(Boolean))];
      // Already allowed: start now. Otherwise the dashboard asks (a pop-up can
      // close before the browser's question is answered).
      if (origins.length && await chrome.permissions.contains({ origins })) {
        const res = await chrome.runtime.sendMessage({ type: 'guide:start', guideId: g.id });
        if (res && res.error) { showError(res.error); return; }
      } else {
        chrome.tabs.create({ url: chrome.runtime.getURL('editor.html') + '?guideme=' + encodeURIComponent(g.id) });
      }
      window.close();
    };
    $('gm-list').append(b);
  }
})();
