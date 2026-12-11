// Draws a step's screenshot with its blur boxes and click highlight baked in,
// and builds the HTML used for exports and the print/PDF view.

const HL_COLOR = '#C9A227'; // gold, same as the dashboard

const imageCache = new Map();
function loadImage(src) {
  if (imageCache.has(src)) return imageCache.get(src);
  const p = new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
  if (imageCache.size > 40) imageCache.clear();
  imageCache.set(src, p);
  return p;
}

// Pixelate a region in place. Blocks are large enough that text inside
// cannot be read or recovered from the exported image.
function pixelate(ctx, x, y, w, h) {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  if (w < 2 || h < 2) return;
  const block = Math.max(12, Math.round(Math.min(w, h) / 3));
  const sw = Math.max(1, Math.ceil(w / block));
  const sh = Math.max(1, Math.ceil(h / block));
  const small = document.createElement('canvas');
  small.width = sw; small.height = sh;
  const sctx = small.getContext('2d');
  sctx.drawImage(ctx.canvas, x, y, w, h, 0, 0, sw, sh);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, sw, sh, x, y, w, h);
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r, newPath = true) {
  if (newPath) ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// The part of the screenshot shown when a step is zoomed in: an area around
// the highlight (or the drawn zoom box), in fractions of the image.
function zoomBox(step, W, H) {
  if (!step.zoom) return null;
  if (step.zoomBox) return step.zoomBox;
  const hl = step.hl;
  if (!hl) return null;
  // Same fraction of width and height keeps the screen's shape.
  const w = Math.min(1, Math.max(0.45, hl.w * 2.4, hl.h * 2.4));
  const h = w;
  let x = hl.x + hl.w / 2 - w / 2, y = hl.y + hl.h / 2 - h / 2;
  x = Math.max(0, Math.min(1 - w, x)); y = Math.max(0, Math.min(1 - h, y));
  return { x, y, w, h };
}

// opts.draft: an extra box being drawn right now ({x,y,w,h,mode}) for live preview.
// opts.crop: cut the picture down to the zoom area (exports).
// opts.showZoom: draw a dashed outline of the zoom area (editor).
// opts.number: the step's number, drawn in the gold click marker (0.20).
async function renderStep(step, canvas, opts = {}) {
  const img = await loadImage(step.image);
  canvas = canvas || document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const W = canvas.width, H = canvas.height;

  const blurs = [...(step.blurs || [])];
  if (opts.draft && opts.draft.mode === 'blur') blurs.push(opts.draft);
  for (const b of blurs) pixelate(ctx, b.x * W, b.y * H, b.w * W, b.h * H);

  let hl = opts.noHighlight ? null : step.hl;
  if (opts.draft && opts.draft.mode === 'highlight') hl = opts.draft;
  if (hl) drawHighlight(ctx, hl, step.hlStyle || {}, W, H, !!opts.handles, opts.number);
  let z = zoomBox(step, W, H);
  if (opts.draft && opts.draft.mode === 'zoom') z = opts.draft;
  if (z && (opts.showZoom || (opts.draft && opts.draft.mode === 'zoom'))) {
    ctx.save();
    ctx.setLineDash([14 * (W / 1280), 10 * (W / 1280)]);
    ctx.lineWidth = Math.max(3, 4 * (W / 1280));
    ctx.strokeStyle = '#1E7B45';
    ctx.strokeRect(z.x * W, z.y * H, z.w * W, z.h * H);
    ctx.restore();
  }
  if (z && opts.crop && !(opts.draft && opts.draft.mode === 'zoom')) {
    const full = document.createElement('canvas');
    full.width = W; full.height = H;
    full.getContext('2d').drawImage(canvas, 0, 0);
    const cw = Math.round(z.w * W), ch = Math.round(z.h * H);
    canvas.width = cw; canvas.height = ch;
    canvas.getContext('2d').drawImage(full, Math.round(z.x * W), Math.round(z.y * H), cw, ch, 0, 0, cw, ch);
  }
  return canvas;
}

// The box that points at what was clicked. style: { color, width: 'thin' |
// 'medium' | 'thick', shape: 'box' | 'oval', dim: true | false }.
// dim grays out everything outside the box; it is off unless the user turns it on.
// mark (0.20): 'both' (numbered gold dot plus the box, the default), 'dot' or 'box'.
const HL_WIDTHS = { thin: 0.55, medium: 1, thick: 1.7 };
function drawHighlight(ctx, hl, style, W, H, handles, number) {
  const x = hl.x * W, y = hl.y * H, w = hl.w * W, h = hl.h * H;
  const scale = W / 1280;
  const k = HL_WIDTHS[style.width] || 1;
  const color = style.color || HL_COLOR;
  const shape = () => {
    ctx.beginPath();
    if (style.shape === 'oval') ctx.ellipse(x + w / 2, y + h / 2, w / 2 + 4 * scale, h / 2 + 4 * scale, 0, 0, Math.PI * 2);
    else roundRect(ctx, x, y, w, h, 6 * scale, false);
  };
  ctx.save();
  // Optional gray-out: fill the whole picture, minus the box, with a see-through gray.
  if (style.dim) {
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    if (style.shape === 'oval') ctx.ellipse(x + w / 2, y + h / 2, w / 2 + 4 * scale, h / 2 + 4 * scale, 0, 0, Math.PI * 2);
    else roundRect(ctx, x, y, w, h, 6 * scale, false);
    ctx.fillStyle = 'rgba(15,23,42,0.35)';
    ctx.fill('evenodd');
  }
  const mark = style.mark || 'both';
  // A thin dark edge under the color keeps the box visible on light and dark pages.
  // With "Dot only" the box is still drawn in the editor (faint) so it can be dragged.
  if (mark !== 'dot' || handles) {
    if (mark === 'dot') ctx.globalAlpha = 0.35;
    shape();
    ctx.lineWidth = Math.max(4, 7 * scale * k);
    ctx.strokeStyle = 'rgba(17,17,17,0.85)';
    ctx.stroke();
    shape();
    ctx.lineWidth = Math.max(2, 4 * scale * k);
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // Numbered click marker: on the box's top-left corner, or in its middle for "Dot only".
  if (mark !== 'box' && number) drawMarker(ctx, mark === 'dot' ? x + w / 2 : x, mark === 'dot' ? y + h / 2 : y, number, color, scale, W, H);
  // Editor only: small squares on the corners and sides to drag.
  if (handles) {
    const s = Math.max(8, 10 * scale);
    for (const [hx, hy] of highlightHandles(hl)) {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#111'; ctx.lineWidth = Math.max(1.5, 2 * scale);
      ctx.fillRect(hx * W - s / 2, hy * H - s / 2, s, s);
      ctx.strokeRect(hx * W - s / 2, hy * H - s / 2, s, s);
    }
  }
  ctx.restore();
}
// Round marker with the step number, kept fully inside the picture.
function drawMarker(ctx, cx, cy, number, color, scale, W, H) {
  const r = Math.max(16, 22 * scale);
  cx = Math.max(r + 2, Math.min(W - r - 2, cx));
  cy = Math.max(r + 2, Math.min(H - r - 2, cy));
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 6 * scale; ctx.shadowOffsetY = 2 * scale;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = color; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = Math.max(2, 3 * scale); ctx.strokeStyle = '#111'; ctx.stroke();
  ctx.fillStyle = '#111';
  ctx.font = `700 ${Math.round(r * (number > 99 ? 0.8 : 1.05))}px -apple-system, 'Segoe UI', Roboto, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(number), cx, cy + r * 0.06);
  ctx.restore();
}
// Handle positions (fractions), in the order nw, n, ne, e, se, s, sw, w.
function highlightHandles(hl) {
  const { x, y, w, h } = hl;
  return [[x, y], [x + w / 2, y], [x + w, y], [x + w, y + h / 2], [x + w, y + h], [x + w / 2, y + h], [x, y + h], [x, y + h / 2]];
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Turns **bold** into <b> after escaping, so step text can emphasize a button name.
function formatText(s) {
  return escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
}

const GUIDE_CSS = `
  :root { --dark: #111111; --gold: #C9A227; --blush: #F8E8EE; --muted: #6B6B6B; --line: #E6E1DA; --bg: #FAF8F5; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--dark); font: 16px/1.55 -apple-system, 'Inter', 'Segoe UI', Roboto, sans-serif; }
  /* 0.20: guide page layout. Dark step list on the left, light header and steps on the right. */
  html { scroll-behavior: smooth; }
  .side { position: fixed; top: 0; left: 0; bottom: 0; width: 290px; background: var(--dark); color: #E8E8E8; overflow-y: auto; padding: 22px 14px 30px; z-index: 5; border-right: 4px solid var(--trail, var(--gold)); }
  .side-brand { display: flex; align-items: center; gap: 9px; color: var(--gold); font-weight: 700; font-size: 15px; letter-spacing: .02em; padding: 0 10px 18px; }
  .side-brand .logo { flex: none; border-radius: 6px; box-shadow: 0 0 0 1px rgba(255,255,255,.15); }
  .side-title { font-size: 14px; font-weight: 600; color: #fff; padding: 0 10px 10px; line-height: 1.35; }
  .side ol { counter-reset: none; }
  .side li { all: unset; display: block; }
  .side a { display: flex; gap: 10px; align-items: baseline; color: #CFCFCF; text-decoration: none; font-size: 14px; padding: 8px 10px; border-radius: 8px; border-left: 3px solid transparent; }
  .side a:hover { background: rgba(255,255,255,.07); color: #fff; }
  .side a.on { background: rgba(201,162,39,.16); color: #fff; border-left-color: var(--gold); }
  .side a .n { flex: none; min-width: 22px; color: var(--gold); font-weight: 700; font-size: 13px; text-align: right; }
  .side a .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .side-btn { display: none; }
  .page { margin-left: 290px; }
  .top { border-bottom: 1px solid var(--line); }
  .top-in { max-width: 920px; margin: 0 auto; padding: 44px 24px 30px; }
  .kicker { color: #9A7B12; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .1em; margin-bottom: 18px; }
  .kicker .logo { display: none; }
  .by { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
  .avatar { flex: none; width: 46px; height: 46px; border-radius: 50%; background: var(--dark); color: var(--gold); font-weight: 700; font-size: 17px; display: grid; place-items: center; border: 2px solid var(--gold); }
  .by-name { font-weight: 600; font-size: 16px; line-height: 1.3; }
  h1 { font-family: 'Playfair Display', Georgia, serif; font-size: 42px; line-height: 1.15; margin: 0 0 10px; }
  .meta { color: var(--muted); font-size: 14px; }
  .toolbar { margin-top: 22px; display: flex; gap: 10px; flex-wrap: wrap; }
  .toolbar button { background: var(--gold); color: var(--dark); border: 0; border-radius: 8px; padding: 10px 18px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
  .toolbar button.ghost { background: transparent; border: 1px solid var(--line); color: var(--dark); }
  .toolbar button.ghost:hover { border-color: var(--gold); }
  main { max-width: 920px; margin: 0 auto; padding: 30px 24px 60px; }
  main li { scroll-margin-top: 16px; }
  @media (max-width: 900px) {
    .side { transform: translateX(-100%); transition: transform .2s; box-shadow: 4px 0 24px rgba(0,0,0,.3); }
    .side.open { transform: none; }
    .page { margin-left: 0; }
    .side-btn { display: block; position: fixed; left: 14px; bottom: 14px; z-index: 6; background: var(--dark); color: var(--gold); border: 1px solid var(--gold); border-radius: 22px; padding: 9px 16px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
    h1 { font-size: 32px; }
  }
  .intro { background: var(--blush); border-radius: 10px; padding: 14px 18px; margin: 0 0 24px; }
  ol { list-style: none; padding: 0; margin: 0; }
  main { counter-reset: step; }
  li.note { background: var(--blush); border-color: #EBCBD7; }
  .tip { border-radius: 8px; padding: 10px 14px; margin: 0 0 14px; font-size: 15px; background: #FFF8E1; border-left: 4px solid var(--gold); }
  .tip.warn { background: #FDECEA; border-left-color: #B3261E; }
  .tip b.lab { display: block; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 2px; }
  li { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 20px 22px 22px; margin-bottom: 22px; counter-increment: step; break-inside: avoid; }
  .text { display: flex; gap: 14px; align-items: center; font-size: 18px; margin-bottom: 16px; }
  .text::before { content: attr(data-n); /* not a CSS counter: folded sections would skip numbers */ flex: none; width: 38px; height: 38px; border-radius: 50%; background: var(--dark); color: var(--gold); font-weight: 700; font-size: 16px; display: grid; place-items: center; }
  .url { display: block; color: var(--muted); font-size: 13px; margin: -8px 0 12px 52px; word-break: break-all; }
  img { display: block; width: 100%; border-radius: 8px; border: 1px solid var(--line); }
  /* 0.21: screenshot frame. Zoomed steps show only the zoom area (the full picture is
     moved and scaled inside the frame); clicking opens the whole screenshot. */
  .shot { position: relative; border-radius: 8px; overflow: hidden; border: 1px solid var(--line); cursor: zoom-in; }
  .shot img { border: 0; border-radius: 0; }
  .shot.z { aspect-ratio: var(--ar); }
  .shot.z img { position: absolute; max-width: none; }
  .shot .hint { position: absolute; right: 10px; bottom: 10px; background: rgba(17,17,17,.82); color: #fff; font-size: 12px; font-weight: 600; padding: 5px 10px; border-radius: 14px; opacity: 0; transition: opacity .15s; pointer-events: none; }
  .shot:hover .hint, .shot:focus-visible .hint { opacity: 1; }
  .shot:focus-visible { outline: 3px solid var(--gold); outline-offset: 2px; }
  /* Full-screen viewer */
  .viewer { position: fixed; inset: 0; z-index: 20; background: rgba(10,10,10,.92); display: none; flex-direction: column; }
  .viewer.open { display: flex; }
  .v-bar { display: flex; align-items: center; gap: 12px; padding: 12px 16px; color: #fff; }
  .v-cap { flex: 1; font-size: 15px; min-width: 0; }
  .v-cap .v-n { color: var(--gold); font-weight: 700; margin-right: 8px; }
  .v-bar button { background: transparent; color: #fff; border: 1px solid rgba(255,255,255,.3); border-radius: 8px; padding: 7px 13px; font: inherit; font-size: 14px; cursor: pointer; }
  .v-bar button:hover { border-color: var(--gold); color: var(--gold); }
  .v-stage { flex: 1; overflow: auto; display: flex; padding: 0 16px 16px; }
  .v-stage img { margin: auto; width: auto; max-width: 100%; max-height: calc(100vh - 80px); border: 0; border-radius: 6px; cursor: zoom-in; }
  .v-stage.big img { max-width: none; max-height: none; cursor: zoom-out; }
  /* 0.24: Guide Me help box in exported guides */
  .gm { position: fixed; inset: 0; z-index: 25; background: rgba(10,10,10,.6); display: none; align-items: center; justify-content: center; padding: 20px; }
  .gm.open { display: flex; }
  .gm-box { background: #fff; border-radius: 14px; max-width: 460px; padding: 22px 24px; border-top: 5px solid var(--gold); box-shadow: 0 20px 50px rgba(0,0,0,.35); }
  .gm-box h2 { font-family: 'Playfair Display', Georgia, serif; margin: 0 0 8px; font-size: 24px; }
  .gm-box ol { list-style: decimal; padding-left: 20px; margin: 10px 0 14px; }
  .gm-box ol li { all: revert; margin: 4px 0; }
  .gm-box a { color: #8A6D0B; font-weight: 600; }
  .gm-btns { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; margin-top: 8px; }
  .gm-btns button { background: transparent; border: 1px solid var(--line); border-radius: 8px; padding: 9px 14px; font: inherit; font-size: 14px; cursor: pointer; }
  .gm-btns button.main { background: var(--gold); border-color: var(--gold); font-weight: 600; }
  /* Sections: one per website, foldable */
  details.sec { margin-bottom: 8px; }
  details.sec > summary { list-style: none; display: flex; align-items: center; gap: 10px; padding: 12px 4px; margin-bottom: 14px; border-bottom: 1px solid var(--line); cursor: pointer; font-size: 19px; font-weight: 600; }
  details.sec > summary::-webkit-details-marker { display: none; }
  details.sec > summary::before { content: ''; width: 9px; height: 9px; border-right: 2px solid var(--muted); border-bottom: 2px solid var(--muted); transform: rotate(45deg); margin: -4px 6px 0 2px; transition: transform .15s; }
  details.sec:not([open]) > summary::before { transform: rotate(-45deg); margin-top: 0; }
  .sec .hash { color: var(--gold); font-weight: 700; }
  .sec .sec-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .sec .sec-count { color: var(--muted); font-size: 13px; font-weight: 400; }
  .sec .sec-open { color: var(--dark); font-size: 14px; font-weight: 500; text-decoration: none; border: 1px solid var(--line); border-radius: 8px; padding: 5px 11px; }
  .sec .sec-open:hover { border-color: var(--gold); }
  .side .side-sec { color: var(--gold); font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; padding: 14px 10px 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  footer { color: var(--muted); font-size: 12px; text-align: center; margin-top: 30px; }
  @media print {
    /* Keep the title and step 1 together on page 1, and size screenshots so
       every step fits on a page (about two per page) with no blank pages. */
    @page { size: auto; margin: 0.5in; }
    body { background: #fff; }
    .side, .side-btn { display: none; }
    .page { margin-left: 0; }
    html { scroll-behavior: auto; }
    .top { background: #fff; color: var(--dark); border-bottom: 3px solid var(--trail, var(--gold)); break-after: avoid; }
    .top-in { max-width: none; padding: 0 0 10px; }
    .kicker { margin-bottom: 6px; }
    .by { margin-bottom: 6px; gap: 8px; }
    .avatar { width: 30px; height: 30px; font-size: 12px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .by-name { font-size: 13px; }
    h1 { font-size: 24px; margin: 2px 0 4px; }
    .meta { color: var(--muted); font-size: 12px; }
    .toolbar { display: none; }
    main { max-width: none; padding: 14px 0 0; }
    .intro { padding: 8px 12px; margin-bottom: 12px; font-size: 14px; }
    li { padding: 10px 12px 12px; margin-bottom: 14px; }
    .text { font-size: 15px; margin-bottom: 8px; }
    .text::before { width: 28px; height: 28px; font-size: 13px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .url { margin: -4px 0 8px 40px; font-size: 11px; }
    img { width: auto; max-width: 100%; max-height: 3.5in; margin: 0 auto; }
    .shot { width: min(100%, calc(3.5in * var(--ar))); margin: 0 auto; }
    .shot img { width: 100%; max-height: none; }
    .shot .hint, .viewer, .gm, #gm-open { display: none !important; }
    details.sec > summary { font-size: 15px; padding: 4px 0; margin-bottom: 8px; }
    details.sec > summary::before, .sec .sec-open { display: none; }
    footer { margin-top: 10px; }
    .tip, li.note { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .tip { padding: 6px 10px; margin-bottom: 8px; font-size: 13px; }
  }
`;

// StepTrail logo for exported guides, inline so the file needs nothing else (0.19).
const GUIDE_LOGO = '<svg class="logo" viewBox="0 0 128 128" width="22" height="22" aria-hidden="true"><rect width="128" height="128" rx="28" fill="#111"/><rect x="22" y="26" width="64" height="46" rx="9" fill="none" stroke="#C9A227" stroke-width="7"/><path d="M66 56 L66 104 L78 92 L87 110 L96 106 L87 88 L104 88 Z" fill="#fff" stroke="#111" stroke-width="4" stroke-linejoin="round"/></svg>';
// The guide's trail name and color for the cover, or null when it has none.
async function trailInfo(guide) {
  const t = guide.trailId && (await WM.getTrails()).find((x) => x.id === guide.trailId);
  return t ? { name: t.name, color: t.color || '#C9A227' } : null;
}

// Initials for the round name badge: "Sol Watkins" -> "SW", "sol" -> "S".
function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0] || '')[0] || '').toUpperCase() + (parts.length > 1 ? parts[parts.length - 1][0].toUpperCase() : '');
}
// One line of plain text for the step list: no **bold** marks or line breaks.
function plainLine(s) {
  return String(s || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\s+/g, ' ').trim() || 'Step';
}

// Small script inside the exported file (0.20): lights up the step being read in
// the step list, opens and closes the list on phones, and copies the page link.
// The page still works without it (some viewers block scripts).
const GUIDE_SCRIPT = `
(function () {
  var links = [].slice.call(document.querySelectorAll('.side a'));
  var side = document.querySelector('.side');
  var btn = document.querySelector('.side-btn');
  if (btn) btn.onclick = function () { side.classList.toggle('open'); };
  links.forEach(function (a) { a.onclick = function () { side.classList.remove('open'); }; });
  // Mark the last step whose top has scrolled past the upper third of the window.
  function update() {
    var cut = window.innerHeight / 3, on = -1, first = -1;
    links.forEach(function (a, i) {
      var li = document.getElementById(a.getAttribute('href').slice(1));
      if (!li || li.closest('details:not([open])')) return; // skips steps in folded sections
      if (first < 0) first = i;
      if (li.getBoundingClientRect().top < cut) on = i;
    });
    if (on < 0) on = first;
    links.forEach(function (a, i) { a.classList.toggle('on', i === on); });
    var cur = links[on];
    if (cur && side && !side.matches(':hover')) {
      var r = cur.getBoundingClientRect();
      if (r.top < 80 || r.bottom > window.innerHeight - 20) cur.scrollIntoView({ block: 'nearest' });
    }
  }
  window.addEventListener('scroll', update, { passive: true });
  update();

  // ---- Sections: fold state is remembered for this guide in this browser. ----
  var secs = [].slice.call(document.querySelectorAll('details.sec'));
  var key = 'steptrail-folds:' + document.title;
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(key) || '{}'); } catch (e) {}
  secs.forEach(function (d, i) {
    if (saved[i]) d.open = false;
    d.addEventListener('toggle', function () {
      saved[i] = !d.open;
      try { localStorage.setItem(key, JSON.stringify(saved)); } catch (e) {}
      update();
    });
  });
  // A step picked in the list opens its section first.
  links.forEach(function (a) {
    a.addEventListener('click', function () {
      var li = document.getElementById(a.getAttribute('href').slice(1));
      var d = li && li.closest('details');
      if (d && !d.open) d.open = true;
    });
  });
  // Printing shows every section.
  window.addEventListener('beforeprint', function () { secs.forEach(function (d) { d.open = true; }); });

  // ---- Guide Me help box (0.24) ----
  var gm = document.querySelector('.gm');
  var gmOpen = document.getElementById('gm-open');
  if (gm && gmOpen) {
    gmOpen.onclick = function () { gm.classList.add('open'); };
    gm.querySelector('.gm-close').onclick = function () { gm.classList.remove('open'); };
    gm.onclick = function (e) { if (e.target === gm) gm.classList.remove('open'); };
    gm.querySelector('.gm-here').onclick = function () {
      gm.classList.remove('open');
      var first = document.querySelector('.shot');
      if (first) first.click();
    };
  }

  // ---- Viewer: click a screenshot to see all of it, arrows for next and back. ----
  var shots = [].slice.call(document.querySelectorAll('.shot'));
  var viewer = document.querySelector('.viewer');
  if (viewer && shots.length) {
    var vImg = viewer.querySelector('img'), stage = viewer.querySelector('.v-stage');
    var vN = viewer.querySelector('.v-n'), vT = viewer.querySelector('.v-t');
    var cur = 0;
    var show = function (i) {
      cur = (i + shots.length) % shots.length;
      var sh = shots[cur], li = sh.closest('li');
      vImg.src = sh.querySelector('img').src;
      vImg.alt = sh.querySelector('img').alt;
      vN.textContent = 'Step ' + sh.getAttribute('data-n');
      vT.textContent = li ? li.querySelector('.text').textContent : '';
      stage.classList.remove('big');
    };
    var open = function (i) { show(i); viewer.classList.add('open'); document.body.style.overflow = 'hidden'; viewer.querySelector('.v-close').focus(); };
    var close = function () {
      viewer.classList.remove('open'); document.body.style.overflow = '';
      var li = shots[cur].closest('li'); if (li) li.scrollIntoView({ block: 'center' });
    };
    shots.forEach(function (sh, i) {
      sh.onclick = function () { open(i); };
      sh.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(i); } };
    });
    viewer.querySelector('.v-prev').onclick = function () { show(cur - 1); };
    viewer.querySelector('.v-next').onclick = function () { show(cur + 1); };
    viewer.querySelector('.v-close').onclick = close;
    // Click the picture to see it at full size; click again to fit the screen.
    vImg.onclick = function (e) { e.stopPropagation(); stage.classList.toggle('big'); };
    stage.onclick = function (e) { if (e.target === stage) close(); };
    document.addEventListener('keydown', function (e) {
      if (!viewer.classList.contains('open')) return;
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight' || e.key === 'k') show(cur + 1);
      else if (e.key === 'ArrowLeft' || e.key === 'j') show(cur - 1);
    });
  }
  // Copy link: only useful when the guide is on a website, not a file on this computer.
  var copy = document.getElementById('copy-link');
  if (copy) {
    if (!/^https?:/.test(location.protocol)) copy.hidden = true;
    copy.onclick = function () {
      navigator.clipboard.writeText(location.href.split('#')[0]).then(function () {
        copy.textContent = 'Link copied'; setTimeout(function () { copy.textContent = 'Copy link'; }, 2000);
      });
    };
  }
})();
`;

// One screenshot. img is a picture (string, already cropped: print view) or
// { src, z } from bakeAll(guide, { full: true }), where z is the zoom area in
// fractions of the picture (or null). The frame then shows only that area.
function shotHtml(img, n) {
  if (!img) return '';
  if (typeof img === 'string') return `<img src="${img}" alt="Screenshot for step ${n}">`;
  const alt = `Screenshot for step ${n}`;
  const hint = `<span class="hint">${img.z ? 'Click to see the whole screen' : 'Click to enlarge'}</span>`;
  if (!img.z) return `<div class="shot" tabindex="0" data-n="${n}" style="--ar:${(img.w / img.h).toFixed(4)}"><img src="${img.src}" alt="${alt}">${hint}</div>`;
  const z = img.z, pct = (v) => (v * 100).toFixed(3) + '%';
  const ar = ((z.w * img.w) / (z.h * img.h)).toFixed(4);
  return `<div class="shot z" tabindex="0" data-n="${n}" style="--ar:${ar}"><img src="${img.src}" alt="${alt}" style="width:${pct(1 / z.w)};left:${pct(-z.x / z.w)};top:${pct(-z.y / z.h)}">${hint}</div>`;
}

// Groups steps into sections, one per website in a row (0.21). Steps with no web
// address (notes, pasted screenshots) stay in the section they follow.
// Returns [{ name, url, idx: [step indexes] }], or null if no step has an address.
function guideSections(guide) {
  const hostOf = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.hostname.replace(/^www\./, '') : ''; } catch { return ''; } };
  if (!guide.steps.some((s) => hostOf(s.url))) return null;
  const groups = [];
  guide.steps.forEach((s, i) => {
    const h = hostOf(s.url);
    let g = groups[groups.length - 1];
    if (!g || (h && g.host && h !== g.host)) { g = { host: h, name: h || 'Getting started', url: h ? s.url : '', idx: [] }; groups.push(g); }
    else if (h && !g.host) { g.host = h; g.name = h; g.url = s.url; }
    g.idx.push(i);
  });
  return groups;
}

function fmtDate(t) {
  return new Date(t || Date.now()).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

// imageUrls[i] is the baked image for guide.steps[i].
// trail (optional): { name, color } shown on the cover with a matching stripe.
// author (optional): the guide maker's name, shown with a round initials badge.
function buildGuideBody(guide, imageUrls, { withPrintButton = false, trail = null, author = '', guideMe = false } = {}) {
  const created = fmtDate(guide.createdAt || guide.updatedAt);
  const updated = fmtDate(guide.updatedAt);
  const n = guide.steps.length;
  const meta = `Created ${escapeHtml(created)}${updated !== created ? ' \u00B7 Updated ' + escapeHtml(updated) : ''} \u00B7 ${n} ${n === 1 ? 'step' : 'steps'}`;
  const steps = guide.steps.map((s, i) => `
    <li id="step-${i + 1}"${s.kind === 'note' ? ' class="note"' : ''}>
      <div class="text" data-n="${i + 1}"><span>${formatText(s.text)}</span></div>
      ${s.tip && s.tip.text ? `<div class="tip${s.tip.kind === 'warn' ? ' warn' : ''}"><b class="lab">${s.tip.kind === 'warn' ? 'Watch out' : 'Tip'}</b>${formatText(s.tip.text)}</div>` : ''}
      ${s.kind === 'start' && s.url ? `<a class="url" href="${escapeHtml(s.url)}">${escapeHtml(s.url)}</a>` : ''}
      ${shotHtml(imageUrls[i], i + 1)}
    </li>`);
  const item = (s, i) => `<li><a href="#step-${i + 1}"><span class="n">${i + 1}.</span><span class="t">${escapeHtml(plainLine(s.text))}</span></a></li>`;
  // Steps grouped by website (0.21). A guide with no web addresses has no sections.
  const groups = guideSections(guide);
  const list = groups
    ? groups.map((g) => `<li class="side-sec">${escapeHtml(g.name)}</li>` + g.idx.map((i) => item(guide.steps[i], i)).join('')).join('')
    : guide.steps.map(item).join('');
  const body = groups
    ? groups.map((g) => `
    <details class="sec" open>
      <summary><span class="hash">#</span><span class="sec-name">${escapeHtml(g.name)}</span><span class="sec-count">${g.idx.length} ${g.idx.length === 1 ? 'step' : 'steps'}</span>${g.url ? `<a class="sec-open" href="${escapeHtml(g.url)}" target="_blank" rel="noopener">Open \u2197</a>` : ''}</summary>
      <ol>${g.idx.map((i) => steps[i]).join('')}</ol>
    </details>`).join('')
    : `<ol>${steps.join('')}</ol>`;
  return `
  <nav class="side" aria-label="Steps"${trail ? ` style="--trail:${escapeHtml(trail.color)}"` : ''}>
    <div class="side-brand">${GUIDE_LOGO}<span>StepTrail</span></div>
    <div class="side-title">${escapeHtml(guide.title)}</div>
    <ol>${list}</ol>
  </nav>
  <button class="side-btn" type="button">Steps</button>
  <div class="page">
  <div class="top"${trail ? ` style="--trail:${escapeHtml(trail.color)}"` : ''}><div class="top-in">
    <div class="kicker">${GUIDE_LOGO}<span>${trail ? escapeHtml(trail.name) + ' \u00B7 ' : ''}Step-by-step guide</span></div>
    ${author ? `<div class="by"><div class="avatar" aria-hidden="true">${escapeHtml(initials(author))}</div><div><div class="by-name">${escapeHtml(author)}</div><div class="meta">${meta}</div></div></div>` : ''}
    <h1>${escapeHtml(guide.title)}</h1>
    ${author ? '' : `<div class="meta">${meta}</div>`}
    ${withPrintButton ? `<div class="toolbar"><button onclick="window.print()">Print or save as PDF</button>${guideMe ? '<button class="ghost" id="gm-open" type="button">Guide Me</button>' : ''}<button class="ghost" id="copy-link" type="button">Copy link</button></div>` : ''}
  </div></div>
  <main>
    ${guide.intro ? `<p class="intro">${formatText(guide.intro)}</p>` : ''}
    ${body}
    <footer>Made with StepTrail</footer>
  </main>
  </div>
  ${guideMe ? `<div class="gm" role="dialog" aria-label="Guide Me"><div class="gm-box">
    <h2>Guide Me</h2>
    <p>Guide Me opens the real website and points at each button for you, one step at a time. It needs the free StepTrail extension for Chrome or Edge.</p>
    <ol>
      <li>Get StepTrail from <a href="https://wt4s.github.io/StepTrail/" target="_blank" rel="noopener">wt4s.github.io/StepTrail</a> (skip this if you have it).</li>
      <li>Open StepTrail's dashboard, go to <b>Guides</b> and click <b>Load guides</b>.</li>
      <li>Choose this file, then press <b>Guide Me</b> on the guide.</li>
    </ol>
    <p><b>Skip these steps next time:</b> on your browser's extensions page, open StepTrail's <b>Details</b> and turn on <b>Allow access to file URLs</b>. Then the Guide Me button in guide files starts right away.</p>
    <div class="gm-btns"><button class="gm-here" type="button">Step through the screenshots here</button><button class="gm-close main" type="button">Got it</button></div>
  </div></div>` : ''}
  ${withPrintButton ? `<div class="viewer" role="dialog" aria-label="Screenshot viewer"><div class="v-bar"><div class="v-cap"><span class="v-n"></span><span class="v-t"></span></div><button class="v-prev" type="button">\u2039 Back</button><button class="v-next" type="button">Next \u203A</button><button class="v-close" type="button">Close</button></div><div class="v-stage"><img alt=""></div></div>` : ''}`;
}

// The steps Guide Me needs, put inside exported HTML so someone with StepTrail
// can load the file and be walked through it (0.24). No screenshots (they are
// already in the page) and no "?..." parts of web addresses.
function guideMeData(guide, author) {
  const bare = (u) => { try { const x = new URL(u); return x.origin + x.pathname + x.hash; } catch { return ''; } };
  const data = {
    app: 'StepTrail', kind: 'guide-me', v: 1, id: guide.id, title: guide.title, author: author || '',
    createdAt: guide.createdAt || null, intro: guide.intro || '',
    steps: guide.steps.map((st) => {
      const out = { text: st.text, kind: st.kind || 'click' };
      if (st.url) out.url = bare(st.url);
      if (st.tip && st.tip.text) out.tip = { text: st.tip.text, kind: st.tip.kind || 'tip' };
      if (st.fp) out.fp = st.fp.weak ? { v: st.fp.v, tag: st.fp.tag, weak: true, box: st.fp.box, win: st.fp.win } : st.fp;
      return out;
    }),
  };
  // "<" written as \u003c so nothing in the data can end the script tag early.
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

// opts.guideMe (0.24): add the Guide Me button and the steps data (default on).
function buildGuideHTML(guide, imageUrls, trail = null, author = '', opts = {}) {
  const gmOn = opts.guideMe !== false;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(guide.title)}</title>
<style>${GUIDE_CSS}</style>
</head>
<body>${buildGuideBody(guide, imageUrls, { withPrintButton: true, trail, author, guideMe: gmOn })}
${gmOn ? `<script type="application/json" id="steptrail-data">${guideMeData(guide, author)}</script>` : ''}
<script>${GUIDE_SCRIPT}</script>
</body>
</html>`;
}

// Makes blurs permanent in the saved screenshots too (not just in exports):
// the original pixels under each blur are overwritten and can't be undone.
// Returns true if anything changed.
async function lockBlurs(guide) {
  let changed = false;
  for (const s of guide.steps) {
    if (!s.image || !s.blurs || !s.blurs.length) continue;
    const c = await renderStep(s, null, { noHighlight: true });
    s.image = c.toDataURL('image/jpeg', 0.9);
    s.lockedBlurs = (s.lockedBlurs || 0) + s.blurs.length;
    s.blurs = [];
    changed = true;
  }
  return changed;
}

// opts.full (0.21, HTML export): keep the whole picture and return
// { src, w, h, z } so the page can show the zoom area and open the rest.
async function bakeAll(guide, opts = {}) {
  const urls = [];
  for (const [i, s] of guide.steps.entries()) {
    if (!s.image) { urls.push(null); continue; }
    const c = await renderStep(s, null, { crop: !opts.full, number: i + 1 });
    const src = c.toDataURL('image/jpeg', 0.88);
    urls.push(opts.full ? { src, w: c.width, h: c.height, z: zoomBox(s, c.width, c.height) } : src);
  }
  return urls;
}
