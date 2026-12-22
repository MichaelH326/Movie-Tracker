// Who is asking, for the Node server: checks a Firebase sign-in token the way web/api/account.php does.
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const PROJECT = 'kinora-a34a9'; // as in web/js/firebase-config.js
const KEYS = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const SLACK = 300;

let keys = null, fetched = 0;
async function firebaseKeys(renew) {
  if (process.env.KINORA_FIREBASE_KEYS) return JSON.parse(readFileSync(process.env.KINORA_FIREBASE_KEYS, 'utf8')); // tests bring their own
  if (keys && Date.now() - fetched < (renew ? 60e3 : 6 * 3600e3)) return keys;
  try {
    const res = await fetch(KEYS, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    keys = await res.json();
    fetched = Date.now();
  } catch (err) { if (!keys) throw err; }
  return keys;
}

/** The account id in a valid token, or null. Throws when Google's keys can't be had. */
export async function accountId(token) {
  const parts = token.length > 8192 ? [] : token.split('.');
  if (parts.length !== 3) return null;
  let head, claims;
  try { [head, claims] = parts.slice(0, 2).map((p) => JSON.parse(Buffer.from(p, 'base64url').toString())); } catch { return null; }
  if (head?.alg !== 'RS256' || typeof head.kid !== 'string' || !claims) return null;
  const now = Date.now() / 1000, { sub, aud, iss, exp, iat } = claims;
  if (aud !== PROJECT || iss !== `https://securetoken.google.com/${PROJECT}` || typeof sub !== 'string' || !sub || sub.length > 128
    || !Number.isInteger(exp) || exp < now - SLACK || !Number.isInteger(iat) || iat > now + SLACK) return null;
  let known = await firebaseKeys(false);
  if (!Object.hasOwn(known, head.kid)) known = await firebaseKeys(true);
  if (!Object.hasOwn(known, head.kid)) return null;
  return verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey(known[head.kid]), Buffer.from(parts[2], 'base64url')) ? sub : null;
}
