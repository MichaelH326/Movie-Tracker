// A backup in the person's own Google Drive: one file, "Kinora backup.json", which each save replaces (Drive keeps the
// older versions). Kinora asks for the narrowest access Google has, drive.file: it can only see files it made itself.
// Google's permission lasts an hour and is only kept in memory, so saving happens when someone asks, never by itself.
import { exportData } from './store.js';
import { driveToken } from './account.js';

const NAME = 'Kinora backup.json';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

const problem = (kind) => Object.assign(new Error(kind), { kind });

async function ask(token, url, options = {}) {
  let res;
  try { res = await fetch(url, { ...options, headers: { ...options.headers, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60000) }); } catch { throw problem('drive-offline'); }
  if (res.ok) return res;
  const reason = (await res.json().catch(() => null))?.error?.errors?.[0]?.reason || '';
  console.error('Google Drive:', res.status, reason);
  if (reason === 'accessNotConfigured') throw problem('drive-off'); // the Drive API isn't turned on in the Google project
  if (reason === 'storageQuotaExceeded') throw problem('drive-full');
  if (res.status === 401 || reason === 'insufficientPermissions' || reason === 'insufficientScopes') { driveToken.forget(); throw problem('drive-access'); }
  throw problem('drive-offline');
}

async function findBackup(token) {
  const q = new URLSearchParams({ q: `name = '${NAME}' and trashed = false`, orderBy: 'modifiedTime desc', pageSize: '1', fields: 'files(id,modifiedTime)' });
  return (await (await ask(token, `${API}?${q}`)).json()).files?.[0] || null;
}

export async function saveToDrive(uid) {
  const token = await driveToken(uid, 'drive-save');
  const data = JSON.parse(exportData());
  delete data.settings.tmdbKey; // a secret has no place in a file that can be shared
  const file = await findBackup(token);
  const edge = `kinora${crypto.randomUUID()}`;
  const part = (type, text) => `--${edge}\r\nContent-Type: ${type}\r\n\r\n${text}\r\n`;
  const body = part('application/json; charset=UTF-8', JSON.stringify(file ? {} : { name: NAME, description: 'Your Kinora library. Restore it in Kinora, under Settings.' }))
    + part('application/json', JSON.stringify(data, null, 2)) + `--${edge}--`;
  await ask(token, `${UPLOAD}${file ? `/${file.id}` : ''}?uploadType=multipart&fields=id`, { method: file ? 'PATCH' : 'POST', headers: { 'content-type': `multipart/related; boundary=${edge}` }, body });
}

/** The saved backup as text, or null when there isn't one. */
export async function readFromDrive(uid) {
  const token = await driveToken(uid, 'drive-restore');
  const file = await findBackup(token);
  return file && (await ask(token, `${API}/${file.id}?alt=media`)).text();
}
