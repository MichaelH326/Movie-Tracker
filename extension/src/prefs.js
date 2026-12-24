// What can be changed on the extension's settings page (options.js), kept in this browser.
export const DEFAULTS = {
  limit: 40,           // minutes: a video this long is asked about once it has loaded
  shorter: true,       // and those from 18 minutes once they've played for a bit
  auto: false,         // no question when it's sure
  corner: 'top right', // where the card shows
  links: true,         // keep the page with the title, for Continue
  share: true,         // recognize videos together
  remind: true,        // to finish what they started
  remindDays: 3,
};
export const prefs = async () => ({ ...DEFAULTS, ...await chrome.storage.local.get(Object.keys(DEFAULTS)) });
