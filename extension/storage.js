// Shared storage helpers. Loaded by the background worker (importScripts)
// and by the popup and editor pages (<script src>).
// Each guide is stored under its own key so the index stays small.

const WM = {
  async getIndex() {
    const { guideIndex } = await chrome.storage.local.get('guideIndex');
    return guideIndex || [];
  },

  async getGuide(id) {
    const key = 'guide:' + id;
    const data = await chrome.storage.local.get(key);
    return data[key] || null;
  },

  async saveGuide(guide) {
    guide.updatedAt = Date.now();
    await chrome.storage.local.set({ ['guide:' + guide.id]: guide });
    const index = await WM.getIndex();
    const entry = {
      id: guide.id,
      title: guide.title,
      createdAt: guide.createdAt,
      updatedAt: guide.updatedAt,
      stepCount: guide.steps.length,
      blurCount: guide.steps.reduce((n, st) => n + (st.blurs ? st.blurs.length : 0) + (st.lockedBlurs || 0), 0),
      site: WM.hostOf((guide.steps.find((st) => st.url) || {}).url || ''),
      trailId: guide.trailId || null,
    };
    const i = index.findIndex((g) => g.id === guide.id);
    if (i >= 0) index[i] = entry;
    else index.unshift(entry);
    await chrome.storage.local.set({ guideIndex: index });
  },

  async deleteGuide(id) {
    await chrome.storage.local.remove('guide:' + id);
    const index = (await WM.getIndex()).filter((g) => g.id !== id);
    await chrome.storage.local.set({ guideIndex: index });
  },

  async newGuide(title, trailId) {
    const guide = {
      id: WM.uid(),
      title: title || 'Untitled walkthrough',
      author: await WM.authorName(), // 0.20: the maker's name, shown on exported guides
      createdAt: Date.now(),
      trailId: trailId || null,
      steps: [],
    };
    await WM.saveGuide(guide);
    return guide;
  },

  // ---------- Trails (folders of guides) ----------
  // Each trail: { id, name, sites: ['portal.example.com', ...], color, createdAt }.
  // A guide belongs to at most one trail (guide.trailId); none means Unfiled.
  async getTrails() {
    const { trails } = await chrome.storage.local.get('trails');
    return trails || [];
  },
  async saveTrails(trails) {
    await chrome.storage.local.set({ trails });
  },
  // The trail that files guides from this website automatically, if any.
  // "example.com" also matches "www.example.com" and "apps.example.com".
  async trailForUrl(url) {
    const host = WM.hostOf(url).toLowerCase().replace(/:\d+$/, '');
    if (!host) return null;
    for (const t of await WM.getTrails()) {
      for (const raw of t.sites || []) {
        const site = String(raw).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '').trim();
        if (site && (host === site || host.endsWith('.' + site))) return t.id;
      }
    }
    return null;
  },
  // Moves a guide into a trail (null = Unfiled).
  async setGuideTrail(id, trailId) {
    const g = await WM.getGuide(id);
    if (!g) return;
    g.trailId = trailId || null;
    await WM.saveGuide(g);
  },

  // Permission pattern for one website, e.g. "https://myportal.example.com/*".
  sitePattern(url) {
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return null;
      return `${u.protocol}//${u.hostname}/*`;
    } catch { return null; }
  },

  // The name shown on guides you make (0.20): the "Your name on guides" setting,
  // or, if that was never set, authorName in owner.json (the owner's copy only).
  async authorName() {
    const { settings } = await chrome.storage.local.get('settings');
    if (settings && typeof settings.authorName === 'string') return settings.authorName.trim();
    try {
      const r = await fetch(chrome.runtime.getURL('owner.json'));
      if (r.ok) return String((await r.json()).authorName || '').trim();
    } catch { /* no owner.json: normal for everyone but the owner */ }
    return '';
  },

  hostOf(url) {
    try { return new URL(url).host; } catch { return ''; }
  },

  uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  },
};

if (typeof self !== 'undefined') self.WM = WM;
