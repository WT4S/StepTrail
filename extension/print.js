// Print view: renders the guide with blur and highlights baked in, then opens
// the browser's print dialog, where "Save as PDF" is one of the destinations.
(async () => {
  const id = location.hash.slice(1);
  const guide = await WM.getGuide(id);
  if (!guide) { document.body.textContent = 'Guide not found.'; return; }
  document.title = guide.title;
  document.getElementById('css').textContent = GUIDE_CSS;
  const urls = await bakeAll(guide);
  const author = typeof guide.author === 'string' ? guide.author : await WM.authorName();
  document.body.innerHTML = buildGuideBody(guide, urls, { trail: await trailInfo(guide), author });
  await Promise.all([...document.images].map((im) => im.decode().catch(() => {})));
  // "Delete after export" is on: the guide is removed from this browser now
  // that the print view holds its own copy.
  if (location.search.includes('del')) await WM.deleteGuide(id);
  if (!location.search.includes('noprint')) setTimeout(() => window.print(), 300);
})();
