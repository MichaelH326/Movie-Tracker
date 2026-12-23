// The hidden page that holds Kinora itself; bridge.js runs inside it. Settings is the page with no pictures to load.
import { SITE } from './kinora.js';
const frame = document.createElement('iframe');
frame.src = `${SITE}/#/settings`;
addEventListener('DOMContentLoaded', () => document.body.append(frame));
