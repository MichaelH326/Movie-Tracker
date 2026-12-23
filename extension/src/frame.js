// The hidden page that holds Kinora itself; bridge.js runs inside it. Settings is the page with no pictures to load.
import { SITE } from './kinora.js';
const frame = document.createElement('iframe');
frame.src = `${SITE}/#/settings`;
addEventListener('DOMContentLoaded', () => document.body.append(frame));

// Chrome may put background.js to sleep before it gets to close this page, and Kinora shouldn't run on unseen.
let limit;
const stay = () => { clearTimeout(limit); limit = setTimeout(() => window.close(), 60 * 1000); };
chrome.runtime.onMessage.addListener((m) => { if (m.type === 'stay') stay(); });
stay();
