// What Kinora keeps, where, and how to get rid of it, in plain words. Change it together with whatever it describes:
// store.js and sync.js (the library), account.js (sign-in), polls.js (polls), api.js (pictures and the catalog).
import { h } from '../ui.js';
import { inApp } from '../native.js';
import { accountsHere } from '../account.js';

export const CONTACT = 'contact.kinoraapp@gmail.com';
const part = (title, ...text) => h('section', h('h2', title), text.filter(Boolean).map((t) => h('p', t)));

export default async function privacy() {
  const accounts = accountsHere();
  return h('div.page.prose', h('header.page-head', h('h1', 'Privacy')),
    h('p', 'Kinora is for keeping track of films. It has no ads, no visitor tracking and nothing for sale, and you can use it without an account.'),
    part('Your library', `The films you add, with your ratings, dates and notes, are saved ${inApp ? 'in the app' : 'in your browser'} on your own device. Without an account or a sync code, they stay there.`),
    accounts && part('With an account', 'Signing in uses Google’s Firebase, which keeps your email address, and your name if you continue with Google. Your password never reaches Kinora’s own server.',
      'A copy of your library is then saved on Kinora’s server, so your other devices can show it. It’s stored under a code made from your account, without your name or email. It isn’t encrypted there, so keep anything truly secret out of your notes.'),
    part('With a sync code', 'The same copy is saved under your code instead. Anyone who has the code can open and change that library.'),
    part('Backups', 'So a fault can’t lose them, the libraries on Kinora’s server are copied once a day. The copies are encrypted, kept privately on GitHub, and deleted after 30 days.'),
    part('Polls and links', 'Votes are anonymous: a poll shows only totals. So you can change your vote later, your device sends a random number that says nothing about you. Polls are deleted after 60 days.',
      'A film, list or taste match you share is in the link itself. Whoever has the link can see it.'),
    part('The browser extension', 'It looks up the likely title of a long video you open, in Kinora’s own search. What you watch goes into your library, as if you had added it yourself.',
      'To recognize a video for the next person, it sends what you confirmed and watched, with a code made from the video’s address that doesn’t show the address, and a random number that is different for every video. The server also keeps a code made from your internet address, so one household counts once. Nothing is shown until three people agree. You can turn this off in the extension’s settings.',
      'The page you watch on is saved with the title in your library, so you can continue there. It goes wherever your library goes, and is removed when you finish. The extension’s settings can turn that off, too.'),
    inApp && part('On your phone', 'The phone’s own search can find the titles in your library, and shows your reminders. Both are kept on the phone and go nowhere else.'),
    inApp && part('Films from a video', 'When you paste a link from Instagram, TikTok or Facebook, this device opens it to read the caption and the words in the video, so that company sees the visit, as if you had opened the link yourself. Screenshots and videos you choose are read on this device and never leave it. Only the names that could be films are looked up in Kinora’s catalog.'),
    part('Other companies', 'Posters, photos and episode names come straight from Wikimedia and TVmaze, so they see your internet address, as any website does. A trailer comes from YouTube, and only once you press Trailer. The company that hosts Kinora sets a cookie to tell browsers from bots, and may keep ordinary visit logs.',
      accounts && 'If you save a backup to Google Drive, Kinora can only see the file it made there.'),
    h('section', h('h2', 'Pictures'),
      h('p', 'Most posters belong to the studios and networks that made them. Kinora shows them so you can recognize a title, and says under Details where each one comes from. Many photos of people are under a free license, with the photographer named on the person’s page.'),
      h('p', 'If a picture is yours and you want it credited differently or taken down, write to ', h('a.link', { href: `mailto:${CONTACT}?subject=${encodeURIComponent('A picture on Kinora')}` }, CONTACT), ' with a link to the page it’s on.')),
    h('section', h('h2', 'Deleting everything'),
      h('p', accounts ? 'Manage account, in Settings, deletes your account and the library saved with it. Backups made before that are deleted within 30 days. ' : '', `Clear library, under Backup in Settings, empties this ${inApp ? 'app' : 'browser'}. `, 'Before that, you can download everything as one file.'),
      h('p', h('a.btn-ghost', { href: '#/settings' }, 'Open Settings'))),
    h('section', h('h2', 'Questions'), h('p', 'Write to ', h('a.link', { href: `mailto:${CONTACT}` }, CONTACT), '.')));
}
