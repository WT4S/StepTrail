// Guide file bridge (0.25): runs on files opened from this computer (file://),
// only when "Allow access to file URLs" is on for StepTrail. On a StepTrail
// guide with Guide Me data, the Guide Me button starts Guide Me straight away
// instead of showing the "load this file" help. On any other file it does nothing.
(() => {
  const node = document.getElementById('steptrail-data');
  const btn = document.getElementById('gm-open');
  if (!node || !btn || window.__stepTrailBridge) return;
  window.__stepTrailBridge = true;

  // The guide inside this file: steps from the Guide Me data, screenshots from the page.
  function readGuide() {
    let data = null;
    try { data = JSON.parse(node.textContent); } catch { return null; }
    if (!data || data.app !== 'StepTrail' || data.kind !== 'guide-me' || !Array.isArray(data.steps)) return null;
    const steps = data.steps.map((st, i) => {
      const img = document.querySelector(`#step-${i + 1} img`);
      const src = img && /^data:image\//.test(img.getAttribute('src') || '') ? img.getAttribute('src') : null;
      return {
        text: String(st.text || ''), kind: st.kind || 'click', url: st.url || undefined,
        tip: st.tip && st.tip.text ? { text: String(st.tip.text), kind: st.tip.kind === 'warn' ? 'warn' : 'tip' } : undefined,
        fp: st.fp && typeof st.fp === 'object' ? st.fp : undefined,
        image: src, hl: null, blurs: [], fromExport: true,
      };
    });
    return { id: data.id || null, title: String(data.title || 'Guide'), author: String(data.author || ''), createdAt: Number(data.createdAt) || Date.now(), intro: String(data.intro || ''), steps };
  }

  // Runs before the page's own button code, so the help box doesn't open.
  document.addEventListener('click', (e) => {
    if (!e.target.closest || e.target.closest('#gm-open') !== btn) return;
    let alive = false;
    try { alive = !!(chrome.runtime && chrome.runtime.id); } catch { /* StepTrail was reloaded */ }
    if (!alive) return; // let the page show its help box
    const guide = readGuide();
    if (!guide) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const label = btn.textContent;
    btn.textContent = 'Starting Guide Me...';
    btn.disabled = true;
    chrome.runtime.sendMessage({ type: 'guide:fromFile', guide }).then((res) => {
      btn.disabled = false;
      btn.textContent = res && res.error ? 'Guide Me' : label;
      if (res && res.error) alert('StepTrail could not start Guide Me: ' + res.error);
    }, () => { btn.disabled = false; btn.textContent = label; });
  }, true);
})();
