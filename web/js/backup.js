// Backing up: the whole library as one file, saved to this device.
import { exportData, updateDevice, today } from './store.js';
import { h, toast } from './ui.js';

export function saveFile(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // Safari reads the file after the click returns
}

export function downloadBackup() {
  const name = `kinora-${today()}.json`;
  saveFile(name, exportData());
  updateDevice({ backupAt: Date.now() });
  toast(`Backup downloaded: ${name}`);
}
