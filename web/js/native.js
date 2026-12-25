// Kinora as an iPhone and iPad app (ios/). The app carries these same pages and shows them under an address of its own,
// kinora://app. It passes /api on to Kinora's server, and does the few things here that a page can't do by itself there.

/** Kinora's public address: links to send to someone lead there, also from the app. */
export const SITE = 'https://kinora.xo.je';

const app = globalThis.webkit?.messageHandlers?.kinora;
export const inApp = Boolean(app);

/** Asks the app for something (Bridge.swift) and waits for its answer. An error's message is a short word for what happened. */
export const call = (what, details = {}) => app.postMessage({ what, ...details });

/** Where this copy of Kinora can be reached from outside, without a slash at the end. */
export const publicOrigin = () => (inApp ? SITE : location.origin);
/** What to call the place a library is saved. */
export const HERE = inApp ? 'on this device' : 'in this browser';

/** A small tick under the finger, on phones that have it. */
export function tick() {
  if (inApp) call('tick').catch(() => {});
  else globalThis.navigator?.vibrate?.(10);
}

/** Hands a file to the share sheet, where it can be saved to Files or Photos. False when the person closed it. */
export async function shareFile(blob, name) {
  let s = '';
  for (const b of new Uint8Array(await blob.arrayBuffer())) s += String.fromCharCode(b);
  return call('file', { name, data: btoa(s) });
}
