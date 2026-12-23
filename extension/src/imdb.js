// Adds a small "Track" button to IMDb title pages that opens the title in Kinora.
(() => {
  const m = location.pathname.match(/\/title\/(tt\d+)/);
  if (!m || document.getElementById('kinora-btn')) return;
  const btn = document.createElement('button');
  btn.id = 'kinora-btn';
  btn.type = 'button';
  btn.textContent = 'Track in Kinora';
  btn.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'open', path: `/imdb/${m[1]}` }));
  document.body.append(btn);
})();
