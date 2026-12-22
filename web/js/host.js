// Requests to Kinora's own server. The free host puts a browser check in front of every address: a small page whose
// script sets a cookie that lasts six hours. Opening the site passes it, but once the cookie runs out while Kinora is
// open (or was opened from the offline cache), requests get that page instead of an answer.

const isCheck = (res) => res.ok && (res.headers.get('content-type') || '').includes('text/html');

let passing = null;
/** Passes the check the way a visit does: a hidden frame opens an address it guards (it lets icons through), and its page runs. */
function passCheck() {
  passing ||= new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.title = '';
    const finish = () => { clearTimeout(limit); frame.remove(); passing = null; resolve(); };
    const limit = setTimeout(finish, 8000);
    // The check loads first and then moves on to the answer itself.
    frame.addEventListener('load', () => { if (frame.contentDocument?.contentType !== 'text/html') finish(); });
    frame.src = `/api/meta?check=${Date.now()}`;
    document.body.append(frame);
  });
  return passing;
}

/** Like fetch. When the host's check answers instead of Kinora, passes it and asks again. */
export async function hostFetch(url, options = {}, first = null) {
  const res = await (first || fetch(url, options));
  if (!isCheck(res) || typeof document === 'undefined' || new URL(url, location.href).origin !== location.origin) return res;
  await passCheck();
  return fetch(url, options);
}
