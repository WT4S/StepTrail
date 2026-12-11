// Builds a guide as a real PDF file in the browser, with no print window.
// Used by "Back up all" so every guide can be saved as a PDF in its trail
// folder in one click. Plain PDF 1.4: built-in Helvetica fonts for text and
// the baked JPEG screenshots (blurs and highlights already drawn in).

const PDF_W = 612, PDF_H = 792, PDF_M = 48;   // US Letter, 2/3 inch margins
const PDF_CW = PDF_W - PDF_M * 2;              // content width
// Helvetica character widths for ASCII 32-126 (per 1000 units of font size).
const PDF_HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
// Curly quotes, dashes and bullets have their own slots in the PDF font encoding.
const PDF_WINANSI = { '\u2018': 145, '\u2019': 146, '\u201C': 147, '\u201D': 148, '\u2013': 150, '\u2014': 151, '\u2026': 133, '\u2022': 149, '\u00A0': 32 };

// Turns text into the single-byte characters the PDF fonts understand.
function pdfChars(s) {
  let out = '';
  for (const ch of String(s || '')) {
    const code = ch.codePointAt(0);
    if (PDF_WINANSI[ch]) out += String.fromCharCode(PDF_WINANSI[ch]);
    else if (code >= 32 && code < 127) out += ch;
    else if (code >= 160 && code < 256) out += ch;
    else if (ch === '\t') out += ' ';
    // Anything else (emoji etc.) can't be shown by the built-in fonts: left out.
  }
  return out;
}
// Removes the **bold** markers (the PDF shows the words in regular type).
function pdfPlain(s) { return String(s || '').replace(/\*\*/g, ''); }
// Width of a line of text in points.
function pdfWidth(s, size, bold) {
  let w = 0;
  for (const ch of s) { const c = ch.charCodeAt(0); w += (c >= 32 && c < 127) ? PDF_HELV[c - 32] : 556; }
  return w * size / 1000 * (bold ? 1.08 : 1);
}
// Splits text into lines that fit maxW. Keeps the user's line breaks.
function pdfWrap(text, size, bold, maxW) {
  const lines = [];
  for (const para of pdfChars(pdfPlain(text)).split('\n')) {
    let line = '';
    for (let word of para.split(' ')) {
      // A single word longer than the line is cut into pieces.
      while (pdfWidth(word, size, bold) > maxW) {
        let cut = word.length - 1;
        while (cut > 1 && pdfWidth(word.slice(0, cut), size, bold) > maxW) cut--;
        if (line) { lines.push(line); line = ''; }
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const test = line ? line + ' ' + word : word;
      if (pdfWidth(test, size, bold) <= maxW) line = test;
      else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
}
// Escapes the characters that have a special meaning inside PDF strings.
function pdfEsc(s) { return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); }
// "#C9A227" -> "0.788 0.635 0.153" (PDF color numbers).
function pdfRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(3)).join(' ');
}

// Makes the PDF for one guide. imageUrls come from bakeAll(guide).
// Returns a Blob ready to download.
async function buildGuidePdf(guide, imageUrls, trail = null, author = '') {
  // Load each baked screenshot: its JPEG bytes and its size.
  const images = [];
  for (const url of imageUrls) {
    if (!url) { images.push(null); continue; }
    const blob = await (await fetch(url)).blob();
    const bmp = await createImageBitmap(blob);
    images.push({ bytes: new Uint8Array(await blob.arrayBuffer()), w: bmp.width, h: bmp.height, name: 'Im' + (images.length + 1) });
    bmp.close();
  }

  // ---- Lay out the pages. y is measured from the top of the page. ----
  const pages = [];
  let ops = null, y = 0;
  const bottom = PDF_H - PDF_M - 18; // leave room for the page number
  const newPage = () => { ops = []; pages.push(ops); y = PDF_M; };
  const text = (x, yy, size, bold, s, color) => ops.push(`BT /F${bold ? 2 : 1} ${size} Tf ${pdfRgb(color)} rg ${x.toFixed(2)} ${(PDF_H - yy).toFixed(2)} Td (${pdfEsc(s)}) Tj ET`);
  const rect = (x, yy, w, h, color) => ops.push(`${pdfRgb(color)} rg ${x.toFixed(2)} ${(PDF_H - yy - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  const circle = (cx, cy, r, color) => {
    const k = 0.5523 * r, Y = PDF_H - cy;
    ops.push(`${pdfRgb(color)} rg ${cx + r} ${Y} m ${cx + r} ${Y + k} ${cx + k} ${Y + r} ${cx} ${Y + r} c ${cx - k} ${Y + r} ${cx - r} ${Y + k} ${cx - r} ${Y} c ` +
      `${cx - r} ${Y - k} ${cx - k} ${Y - r} ${cx} ${Y - r} c ${cx + k} ${Y - r} ${cx + r} ${Y - k} ${cx + r} ${Y} c f`);
  };
  newPage();

  // Header: kicker, title, step count and date, gold rule.
  text(PDF_M, y + 10, 9, true, pdfChars((trail ? trail.name.toUpperCase() + ' \u00B7 ' : '') + 'STEP-BY-STEP GUIDE'), '#9A7B12');
  y += 18;
  for (const line of pdfWrap(guide.title || 'Untitled guide', 22, true, PDF_CW)) { y += 26; text(PDF_M, y, 22, true, line, '#111111'); }
  const date = new Date(guide.updatedAt || guide.createdAt || Date.now()).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  y += 18; text(PDF_M, y, 10, false, pdfChars(`${author ? 'By ' + author + ' \u00B7 ' : ''}${guide.steps.length} steps \u00B7 Updated ${date}`), '#6B6B6B');
  y += 10; rect(PDF_M, y, PDF_CW, 3, trail && /^#[0-9a-f]{6}$/i.test(trail.color) ? trail.color : '#C9A227'); y += 20; // stripe in the trail's color

  // Optional intro in a pink box.
  if (guide.intro) {
    const lines = pdfWrap(guide.intro, 11, false, PDF_CW - 24);
    const h = lines.length * 15 + 16;
    rect(PDF_M, y, PDF_CW, h, '#F8E8EE');
    lines.forEach((l, i) => text(PDF_M + 12, y + 19 + i * 15, 11, false, l, '#111111'));
    y += h + 18;
  }

  // Steps: number circle, text, tip box, start link, screenshot.
  const tx = PDF_M + 36, tw = PDF_CW - 36;
  guide.steps.forEach((s, i) => {
    const lines = pdfWrap(s.text || ' ', 12, false, tw);
    const textH = Math.max(lines.length * 16, 24);
    const tip = s.tip && s.tip.text ? pdfWrap(s.tip.text, 10.5, false, tw - 22) : null;
    const tipH = tip ? 16 + tip.length * 14 + 12 : 0;
    const url = s.kind === 'start' && s.url ? pdfWrap(s.url, 9, false, tw) : null;
    const urlH = url ? url.length * 12 + 6 : 0;
    const im = images[i];
    let iw = 0, ih = 0;
    if (im) {
      iw = tw; ih = iw * im.h / im.w;
      const maxH = Math.min(330, bottom - PDF_M - textH - tipH - urlH - 30);
      if (ih > maxH) { ih = maxH; iw = ih * im.w / im.h; }
    }
    const blockH = textH + 8 + (tip ? tipH + 8 : 0) + urlH + (im ? ih + 8 : 0) + 14;
    if (y + blockH > bottom && y > PDF_M + 1) newPage(); // keep a step on one page

    // Number in a dark circle with a gold digit, like the HTML guide.
    const num = String(i + 1);
    circle(PDF_M + 12, y + 12, 12, '#111111');
    text(PDF_M + 12 - pdfWidth(num, 10, true) / 2, y + 15.5, 10, true, num, '#C9A227');
    lines.forEach((l, k) => text(tx, y + 16 + k * 16, 12, false, l, '#111111'));
    y += textH + 8;

    if (tip) {
      const warn = s.tip.kind === 'warn';
      rect(tx, y, tw, tipH, warn ? '#FDECEA' : '#FFF8E1');
      rect(tx, y, 3, tipH, warn ? '#B3261E' : '#C9A227');
      text(tx + 12, y + 14, 8.5, true, warn ? 'WATCH OUT' : 'TIP', warn ? '#B3261E' : '#8A5A00');
      tip.forEach((l, k) => text(tx + 12, y + 29 + k * 14, 10.5, false, l, '#111111'));
      y += tipH + 8;
    }
    if (url) { url.forEach((l, k) => text(tx, y + 9 + k * 12, 9, false, l, '#6B6B6B')); y += urlH; }
    if (im) {
      rect(tx - 0.5, y - 0.5, iw + 1, ih + 1, '#E6E1DA'); // thin border
      ops.push(`q ${iw.toFixed(2)} 0 0 ${ih.toFixed(2)} ${tx.toFixed(2)} ${(PDF_H - y - ih).toFixed(2)} cm /${im.name} Do Q`);
      y += ih + 8;
    }
    y += 14;
  });
  // Page numbers and the closing line.
  pages.forEach((p, n) => {
    ops = p;
    const label = n === pages.length - 1 ? `Made with StepTrail  \u00B7  Page ${n + 1} of ${pages.length}` : `Page ${n + 1} of ${pages.length}`;
    const s = pdfChars(label);
    text((PDF_W - pdfWidth(s, 8.5, false)) / 2, PDF_H - PDF_M + 10, 8.5, false, s, '#6B6B6B');
  });

  // ---- Write the PDF objects. ----
  const used = images.filter(Boolean);
  const chunks = [], offsets = [];
  let size = 0;
  const put = (part) => { const b = typeof part === 'string' ? Uint8Array.from(part, (c) => c.charCodeAt(0)) : part; chunks.push(b); size += b.length; };
  const obj = (n, body) => { offsets[n] = size; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };
  // Numbering: 1 catalog, 2 page list, 3-4 fonts, then images, then pages.
  const firstImg = 5, firstPage = firstImg + used.length;
  const pageIds = pages.map((_, n) => firstPage + n * 2);
  put('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put(`<< /Type /Pages /Kids [${pageIds.map((id) => id + ' 0 R').join(' ')}] /Count ${pages.length} >>`));
  obj(3, () => put('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
  obj(4, () => put('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
  used.forEach((im, k) => obj(firstImg + k, () => {
    put(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`);
    put(im.bytes); put('\nendstream');
  }));
  const xobjects = used.map((im, k) => `/${im.name} ${firstImg + k} 0 R`).join(' ');
  pages.forEach((p, n) => {
    const content = p.join('\n');
    obj(pageIds[n], () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_W} ${PDF_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${xobjects} >> >> /Contents ${pageIds[n] + 1} 0 R >>`));
    obj(pageIds[n] + 1, () => put(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  });
  const xref = size, count = firstPage + pages.length * 2;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n++) table += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
  put(table + `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
