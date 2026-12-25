// Backing up: the whole library as one file, saved to this device.
import { exportData, updateDevice, today } from './store.js';
import { inApp, shareFile } from './native.js';
import { h, toast } from './ui.js';

/** Resolves to whether it was saved, as far as anyone can tell: a browser doesn't say. */
export async function saveFile(name, text) {
  const file = new Blob([text], { type: 'application/json' });
  if (inApp) return shareFile(file, name);
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // Safari reads the file after the click returns
  return true;
}

export async function downloadBackup() {
  const name = `kinora-${today()}.json`;
  if (!await saveFile(name, exportData()).catch(() => false)) return;
  updateDevice({ backupAt: Date.now() });
  toast(inApp ? 'Backup saved' : `Backup downloaded: ${name}`);
}
