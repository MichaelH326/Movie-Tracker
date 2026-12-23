// Pulling a sheet down with a finger closes it, as in any app. Its close button, Escape and Back do the same.
const PULLED = 90; // px: far enough to mean it

/** Only sheets at the bottom of the screen, and only from the top of what's in it, so scrolling inside it still works. */
export function pullToClose(sheet, close) {
  let y0 = 0, at0 = 0, pull = 0, state = '';
  sheet.addEventListener('touchstart', (e) => {
    state = e.touches.length === 1 && !e.target.closest('input[type=range], textarea, iframe') && sheet.getBoundingClientRect().bottom >= innerHeight - 1 ? 'maybe' : '';
    y0 = e.touches[0].clientY;
    at0 = e.timeStamp;
    pull = 0;
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (!state) return;
    const by = e.touches[0].clientY - y0;
    if (state === 'maybe') {
      if (Math.abs(by) < 6) return;
      state = by > 0 && sheet.scrollTop <= 0 ? 'pulling' : '';
      if (!state) return;
    }
    if (e.cancelable) e.preventDefault();
    pull = Math.max(0, by);
    sheet.style.transition = 'none';
    sheet.style.translate = `0 ${pull}px`;
  }, { passive: false });
  const end = (e) => {
    if (state !== 'pulling') return;
    state = '';
    const fast = pull > 30 && pull / Math.max(1, e.timeStamp - at0) > 0.6;
    if (e.type === 'touchend' && (pull > PULLED || fast)) {
      sheet.style.transition = 'translate 0.16s ease-in';
      sheet.style.translate = '0 100%';
      setTimeout(close, 150);
    } else {
      sheet.style.transition = 'translate 0.2s ease-out';
      sheet.style.translate = '';
    }
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
}
