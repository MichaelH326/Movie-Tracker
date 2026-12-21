// Backing up: the whole library as one file, saved to this device.
import { exportData, updateDevice } from './store.js';
import { h, toast } from './ui.js';

export function downloadBackup() {
  const name = `kinora-${new Date().toISOString().slice(0, 10)}.json`;
  const url = URL.createObjectURL(new Blob([exportData()], { type: 'application/json' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // Safari reads the file after the click returns
  updateDevice({ backupAt: Date.now() });
  toast(`Backup downloaded: ${name}`);
}
