// Adds a small "Track" button to IMDb title pages that opens the title in Reeltrack.
(() => {
  const m = location.pathname.match(/\/title\/(tt\d+)/);
  if (!m || document.getElementById('reeltrack-btn')) return;
  const btn = document.createElement('button');
  btn.id = 'reeltrack-btn';
  btn.type = 'button';
  btn.textContent = 'Track in Reeltrack';
  btn.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'open', path: `/imdb/${m[1]}` }));
  document.body.append(btn);
})();
