// What the iPhone app tells the phone about the library (ios/Kinora/Phone.swift): the films, so the phone's own search
// finds them, and the planned ones still to come, for a reminder on the day they're out.
import { getEntries, getDevice, updateDevice, subscribe, statusLabel, today } from './store.js';
import { inApp, call } from './native.js';
import { toast } from './ui.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/; // of some only the month or year is known
/** Whether a title can have a reminder. */
export const comes = (media) => DAY.test(media.date || '') && media.date > today();
export const remindersOn = () => Boolean(inApp && getDevice().reminders);

/** What the phone gets. */
export function forPhone(entries = getEntries()) {
  return {
    on: remindersOn(),
    films: entries.map((e) => ({ id: e.id, title: e.media.title, about: [e.media.year, statusLabel(e.status, e.media.type)].filter(Boolean).join(' · ') })),
    coming: remindersOn() ? entries.filter((e) => e.status === 'planning' && comes(e.media)).map(({ id, media }) => ({ id, title: media.title, date: media.date })) : [],
  };
}

/** Reminders for every planned film, on or off. The phone asks the person the first time. Answers whether they're on. */
export async function setReminders(on) {
  const may = !on || await call('notify').catch(() => false);
  if (may) updateDevice({ reminders: on });
  else toast('Notifications are off for Kinora', { action: 'Settings', onAction: () => call('settings').catch(() => {}), about: 'reminders' });
  return on && may;
}

let told = '', timer;
async function tell() {
  const now = forPhone(), text = JSON.stringify(now);
  if (text === told) return;
  told = text;
  const allowed = await call('library', now).catch(() => true);
  if (!allowed && getDevice().reminders) updateDevice({ reminders: false }); // turned off in the phone's settings
}
export function keepPhoneInformed() {
  const soon = () => { clearTimeout(timer); timer = setTimeout(tell, 1500); };
  subscribe(soon);
  soon();
}
