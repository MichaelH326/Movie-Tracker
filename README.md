# Kinora

A clean, local-first tracker for movies, and for TV shows if you want them. It's in the spirit of MyAnimeList, AniList and Kitsu, but for film.

It ships as four things from one codebase:

- **Website**: a static app in `web/`. It runs as it is, without a build step; the published site is bundled into one script.
- **Installable app (PWA)**: install it from the browser; it works offline.
- **iPhone and iPad app**: a native app that carries the same pages (`ios/`, see its [README](ios/README.md)).
- **Browser extension** (Chrome/Edge/Brave, Manifest V3): notices the films and episodes you play on any site, asks what they are, and keeps your library's status and how far in you are up to date. Also a popup for quick adding and +1 episode, a right-click "Search Kinora", and a "Track" button on IMDb title pages.

## Movies first, shows when you want them

Shows are **off by default**. Until you turn on **Settings → Track TV shows**, the app is movies-only: browse, search, the library, stats and the extension show only movies. Turn shows on and you get a Movies/Shows switch, the next episode by name ("Watched S2 E4"), and automatic completion at the last episode. A show that's still running isn't completed then but caught up: it waits under Watching and returns to Home when there's a new season. Turning shows off again hides them but keeps your show entries.

## Features

- **Library**: posters under Plan to watch and Watched, with your rating below each. Your highest rated come first. The order (date, rating, length, release year or title), Watching, On hold, Dropped, favorites, genres and a list view are behind the filter button.
- **Entries**: status, score, episode progress, start and finish dates (filled in automatically), rewatch count, private notes and favourite.
- **Score formats**: 10 point, 10 point decimal, 100 point or 5 stars. Scores are stored precisely, so switching formats loses nothing.
- **Home**: your next films in a carousel, then rows: From people you follow, For you, Trending, New releases, Coming soon, Top rated and Award winners.
- **Pick for me**: one film for tonight from your list, by length and mood (`#/tonight`).
- **Fast start**: tap the well-known films you've seen, and they're in your library, without a date (`#/start`).
- **Rate one by one**: the films you've watched and not rated, one at a time (`#/rate`). Fast start leads there.
- **Checklists**: every Best Picture, Best Animated Feature and Best International Feature winner to tick off, the Top 100, and everything by Pixar, Studio Ghibli, Disney's animation studio and four others (`#/checklists`). Typing a studio's name in search finds its list.
- **Daily puzzle**: guess the film from a blurred poster in six tries. Everyone gets the same film, and the score can be shared (`#/puzzle`).
- **Taste match**: send your film ratings as a link. Your friend sees how well you match, what you both love and where you disagree. The ratings are only in the link, never on the server (`#/match`).
- **On this day**: Home shows a film you watched on this date in an earlier year.
- **Party polls**: choose some films, set a day and time if you like (guests can add it to their calendar), send the link, and everyone taps what they'd be happy to watch. Votes are anonymous: only totals are shown, and guests need no name or account. Polls are deleted after 60 days.
- **Follow people**: follow a director or actor, and their new and upcoming films show on Home as the catalog gets them.
- **Series**: film series in order, with how far you are, and one button to plan the rest (`#/series`).
- **Sharing**: a film from its "…" menu, or a list from the library's filter button. The links open without an account, and show a poster in messaging apps that the host lets through.
- **Your year**: your year in film as a few cards and one picture to share. It's under Stats, and on Search in December and January.
- **Stats** (from the top of Library): time watched, mean score, score distribution, top genres with average score, release decades, titles finished per month, highest rated and favourites.
- **Search**: one search box, then shortcuts to Pick for me, genres, Top 100, checklists, series, people and the daily puzzle. Classics and all movies are at the end of Genres. It also understands kinds of film: "horror movies", "90s comedies", "best films of 1994", "Korean horror". And questions: "movies with Tom Hanks", "movies like Inception", "dinosaur movies" and "films set in Paris", "documentaries about space", which go by the descriptions (`web/js/kinds.js`).
- **Your data**: everything is stored in your browser, and no account is needed. Each device has its own library unless you sign in or turn on **sync** (see below). Settings has a backup you can download and restore, here or on another device; a dot on Settings says when a backup is due.

## When something goes wrong

- **A full browser:** a change the browser refuses to save stays on screen, and Kinora says so and offers a backup (`kinora:unsaved` in `store.js`). A restore that doesn't fit is taken back whole.
- **An unreadable library** is set aside, and can be downloaded, before a new one is started. Settings and titles this version doesn't understand are ignored instead of breaking pages.
- **Dialogs** all go through `openDialog` in `ui.js`, so Back always closes them. Leaving the editor with unsaved changes offers to go back to them.
- **New versions:** an open app looks for one when someone comes back to it after half an hour, and moves to it the next time, but never while they're in the middle of something (end of `main.js`).
- **The live site** is opened in a real browser after every deploy and every six hours (`site-check.yml`). The run fails when the app doesn't start or the catalog doesn't answer.
- **Going back** after a bad release: press Revert on the merged pull request and merge the one GitHub makes. The deploy workflow then puts the earlier app and its catalog back. People's libraries, accounts and polls are in tables of their own that an install never touches, and the earlier app reads a library saved by the newer one.
- **Privacy** (`#/privacy`, `web/js/views/privacy.js`) says what's kept and where. Change it with whatever it describes.

## Sync between devices

Off until someone turns it on in **Settings → Your library**, by signing in (see [Accounts](#accounts)) or with a sync code. A device uses one or the other, and both merge libraries the same way.

A sync code stores a copy of the library on the Kinora server under a random 20-character code; entering the code (or opening its link, or scanning the QR code) on another device combines the two libraries and keeps them the same from then on. Titles, scores, notes, activity, the score format and the TV shows setting are synced. The theme and list view follow an account, but not a sync code. Catalog settings and the TMDB key always stay on the device.

- **Nothing is overwritten.** Each device remembers a fingerprint of what it last synced, so a merge knows who added, changed or removed a title (`web/js/merge.js`). If both devices changed the same title, the later change wins, and notes from the other are kept. The first sync never removes anything.
- **The server only stores the latest copy** and refuses a write based on an older one; the device then merges again (`web/js/sync.js`, `web/api/sync.php`, `server/sync.mjs`).
- **The code is the only key.** Anyone who has it can read and change that library. The server stores it hashed, but the library itself isn't encrypted there. Use HTTPS on a public site: without it, the code and the library cross the network in the clear.
- Clearing a library turns sync off on that device first. **Delete the synced copy** removes it from the server, and every device keeps its own library.

On PHP hosting the copies live in the table `sync_libraries`, created on first use and never touched by catalog installs. All copies together get 100 MB, and those under a sync code at most 40 of it, so made-up codes can't keep people who signed in from saving. The Node server keeps them in `data/sync.db`. Sync isn't a backup: a title you remove is removed everywhere.

### Backups

The host keeps no backups, so `.github/workflows/backup.yml` copies the table `sync_libraries` every day (`scripts/backup.mjs`, `web/api/backup.php`). Polls and what the extension's users recognized aren't in it. Sign-ins are kept by Firebase, not here.

- **Where:** files on this repository's draft release **Library backups**, for 30 days. Keep it a draft: only people who can write to the repository see drafts. The run fails if it was published.
- **Encrypted** with the `BACKUP_PASSWORD` secret, or with `MYSQL_PASSWORD` when that isn't set. Keep a copy of the password outside GitHub, and when you change either secret, put the old one in `BACKUP_PASSWORD` to open older backups.
- **Checked:** each backup is downloaded again and opened. A run fails, and GitHub emails, when libraries can't be read or more than half are gone; older backups are then kept.
- **Restore:** Actions → **Back up libraries** → Run workflow, with `latest` or a file's name under *restore*. It adds the libraries that are missing and leaves the others. After losing the whole database, also tick *lost*, which replaces libraries started since. Each device then combines the restored copy with its own; a library someone deleted before the backup stays deleted.

## Accounts

Optional. Firebase Authentication does the signing in (Google, or email and password), and the library is saved in Kinora's own database, in the same table and with the same merging as sync codes. It also stays in the browser, so Kinora works offline and changes go up later.

- **Sign-in page:** `#/signin` (`web/js/views/login.js`). A new visitor sees it once; anyone with a library or a link goes straight on, and Continue without an account is always there. After that it's behind Settings → Account.
- **Code:** `web/js/account.js` talks to Firebase, `web/js/sync.js` and `web/js/merge.js` do the syncing, `web/js/views/account.js` is the Settings part. Firebase is a separate file that is only downloaded on the sign-in page or once signed in. Running from `web/`, build it first: `npm ci && npm run build:firebase`.
- **Whose library:** the browser sends Firebase's sign-in token, and the server checks its signature against Google's public keys, the project and the time (`web/api/account.php`, `server/account.mjs`) before it opens that account's library. PHP needs its curl and openssl extensions, and access to googleapis.com.
- **Project:** `web/js/firebase-config.js` holds the public web config; the project's id is also in the two server files. With `accountsOpen = false`, only browsers that opened Kinora with `?accounts=on` see accounts. Never put a service account key in this repository.
- **Firebase console:** Google and Email/Password have to be on under Authentication → Sign-in method, and the site's domain listed under Settings → Authorized domains. Firestore isn't used.
- **Google sign-in** goes to Google's page in the same tab and comes straight back (`goToGoogle` and `arriveFromGoogle` in `web/js/account.js`), because Safari breaks Firebase's own window. The site's address, such as `https://kinora.xo.je/`, has to be listed under Authorized redirect URIs of the project's web client in the Google Cloud console, with the slash at the end; `http://localhost:8787/` too, to try it locally.
- **Google Drive:** people who sign in with Google can keep their backup in their own Drive (`web/js/drive.js`), with the `drive.file` permission, which only covers files Kinora made. The Google Drive API has to be enabled in the project's Google Cloud console.
- Deleting an account (Settings → Account → Manage account) deletes its library from the server. Every device keeps its own copy.

## The catalog: Kinora's own open-data database

Kinora builds its own movie and TV database from official sources that publish their data under licenses allowing reuse. It doesn't scrape and doesn't depend on any one company's API key.

| Source | License | What it contributes |
|---|---|---|
| [Wikidata](https://www.wikidata.org) | CC0 (public domain) | Movies: titles, release dates, runtime, genres, directors, cast and characters, awards, IMDb/TMDB cross-reference IDs |
| [Wikipedia](https://en.wikipedia.org) | CC BY-SA 4.0 | Plot summaries (article intros), plus lead images **only when freely licensed** |
| [Wikimedia Commons](https://commons.wikimedia.org) | Per-file free license | Those images, each stored with its author and license |
| [TVmaze](https://www.tvmaze.com/api) | CC BY-SA 4.0 | Shows: summaries, genres, network, status, ratings, seasons, episodes and cast |

Deliberately not used:

- **IMDb datasets**: licensed for personal, non-commercial use only.
- **TMDB**: its terms don't allow building a separate database from it. It remains an *optional* source with each user's own key.
- **Fair-use posters**: most film posters are copyrighted. Kinora uses only posters on Wikimedia Commons, through Wikidata's *film poster* property, with each file's license confirmed. That's about 800 real posters, mostly public-domain classics.

### Artwork

- **Every title has art.** Titles without an image get a generated poster: a palette from the main genre, one of four layouts, and the title, year and director. Real images that fail to load fall back to it.
- **Shows** use TVmaze images.
- **Credits:** Details on a film's or person's page says where the picture comes from and links to its page at Wikimedia, which has the author and license (`pictureCredit` in `web/js/ui.js`, `picture_credit` in `web/api/open.php`). The Privacy page says how to ask for a picture to be taken down.
- **Movie posters from Wikipedia (free, no key):** `npm run ingest -- --wiki-posters` stores the link to each film's Wikipedia infobox image, which is nearly always the theatrical poster. It uses Wikipedia's public API (no key, no scraping), batches 50 films per request, goes most popular first, and resumes. Only the link is stored; images load from Wikimedia's servers.
  - **Copyright:** most of these posters are *not* freely licensed. Wikipedia hosts them as non-free files under fair use (low resolution, for identification). They're stored with the credit "© its copyright holder · via Wikipedia" and their own source key, separate from free Commons posters. Showing them is the deployer's decision; `npm run ingest -- --remove-wiki-posters` takes them all out again.
- **TMDB cover links (optional, needs a TMDB key):** with a TMDB key, Kinora gets each title's poster and backdrop links from TMDB's official API (no scraping) and **stores the links in the catalog**, so the app serves them from our database without calling any third-party API. Only the links are stored; the images stay on TMDB's image CDN, and the app shows TMDB's attribution. Lookups use each title's TMDB or IMDb ID (from Wikidata), not title searches, so matches are exact. There are two ways to fill them:
  - all at once: `TMDB_API_KEY=your_key npm run ingest -- --tmdb-images`, most popular first. Add `--tmdb-limit N` to cap a run, or `--movies-only`. Re-runs skip titles already looked up, including ones TMDB has nothing for.
  - on demand: start the server with `TMDB_API_KEY=your_key npm start`. The first time a page shows a title without art, the server looks it up once and saves the link (write-through). Every later view reads it from the database.

  Existing free images (Commons posters, TVmaze) are kept; TMDB only fills gaps. Check [TMDB's API terms](https://www.themoviedb.org/api-terms-of-use) for your use; commercial use needs a TMDB licence.

### People

Every actor, director, creator and credited crew member has a page. It shows their photo and details, "Known for", a full filmography grouped by role (with characters, filterable by movies or shows, sortable by newest, oldest or popular), frequent collaborators and a genre mix. A **People** page ranks everyone by how popular their work is, search includes people, and every cast and crew card on a title page links through.

- **The index is built from the catalog itself:** cast lists, directors, creators and staff become `people` and `credits` tables (about 57,000 people and 216,000 credits). It needs no network and is rebuilt automatically at the end of every ingest.
- **Enrichment from free sources:** `npm run ingest -- --people [--people-limit 5000] [--bio-limit 2500]`, most popular first, resumable.
  - People are matched to Wikidata through the films they're credited on, so a name only links to the person actually credited.
  - Two people with one name have a page each: `catalog/namesakes.json` lists them, best known first, and a film with one of the others says so in `extra.who` (`scripts/ingest/namesakes.mjs`).
  - **Facts** come from Wikidata (CC0): description, birth and death dates, birthplace and occupations.
  - **Photos** come from Wikimedia Commons, free licenses only, with each file's author and license confirmed and shown.
  - **Bios** come from the intro of the person's English Wikipedia article (CC BY-SA).
  - Show actors without one get their TVmaze photo, whose license TVmaze doesn't state.
  - `node scripts/people-photos.mjs FOUND.json` puts photos straight into `catalog/mysql/` for people who have none, without a
    full export. On 2026-12-24 it added about 28,000; its first lines say where they came from.
    Copyrighted portraits shown by a Wikipedia were left out.
    With `--swap` it also replaces photos that aren't under a free license. On 2026-12-24 that put free photos in place of
    3,944 from TVmaze and took out the 101 copyrighted portraits.
  - In a cast, the person's own photo goes before the one TVmaze has for the show.

### Trailers and where to watch

`npm run ingest -- --extras` adds both from Wikidata (CC0), with no keys and no scraping. Movies are matched by Wikidata ID, shows by IMDb ID. The step resumes if interrupted.

- **Trailers:** Wikidata's "YouTube video ID", usually the official trailer. Title pages have a Trailer button that opens a player using YouTube's privacy-enhanced mode; nothing loads from YouTube until you press it.
- **Where to watch:** each title's page on Netflix, Prime Video, Disney+, Max, Hulu and Apple TV, built from the service IDs Wikidata stores and each service's own link format, plus Plex's "where to stream" page. These are the title's pages on each service, not a guarantee it's streaming in your region, so the app says "Find on…" and notes that availability varies.
- **Free to watch:** public-domain films that have a video on Wikimedia Commons get a "Free to watch" link.

### Fair-use images (private deployments)

`npm run ingest -- --people-images` adds Wikipedia images for people with no free photo, the same way `--wiki-posters` does for films. These are mostly copyrighted images that Wikipedia uses under fair use, so they're labelled "© its copyright holder · via Wikipedia". This suits a private deployment; before making the site public, decide whether to keep them. `--remove-people-images` and `--remove-wiki-posters` take them out again.

### Snapshot for static hosting and offline use

`npm run snapshot` exports the most popular titles (about 420 movies and 150 shows, with summaries, genres and cast), plus up to four best-known titles for each of the 300 most popular people, to `web/data/snapshot.json`. Everyone credited in those titles (about 3,700 people) gets a page; options: `--movies`, `--shows`, `--stars`, `--people`. With no catalog server reachable, the app uses it automatically, so a plain static deployment, the extension offline and previews all show real data.

Every title records which sources it came from (`sources` table). The app shows that attribution, with licenses, on each title page, as CC BY-SA requires.

### Build it

```bash
npm run ingest            # full build → data/kinora.db
npm start                 # app + API at http://localhost:8787
```

A full build lists notable films from 1920 to next year: by default, films with articles in at least 12 Wikipedia languages, and 4 for unreleased films. It adds Wikipedia summaries, walks TVmaze's show index, and fetches episodes and cast for the 1,500 most-followed shows. It's polite by design: a user agent that identifies the tool, per-host pacing within each API's published limits, and backoff on 429/5xx responses. Expect it to take an hour or two. Wikipedia summaries are the slow part on shared IPs, because Wikimedia rate-limits anonymous clients per IP; the client adapts its pace automatically. They're fetched most popular first, and `--wiki-limit N` caps a run. Re-running it updates titles in place.

Four things about films are settled from Wikipedia rather than Wikidata, because Wikidata alone misleads:

- **Popularity** (`scripts/ingest/views.mjs`): half from how many Wikipedias have an article, half from how many people read the English one on an ordinary day of the last sixty.
- **Genres** (`genres.mjs`): what the summary's first sentence calls the film comes first; of Wikidata's labels only those that fit are added. Shows also get what TVmaze says they are: Animation, Reality, Game Show, Talk Show, News (`showGenres`).
- **Running times** (`infobox.mjs`): from the article's infobox, since Wikidata often has the longest cut or none.
- **Release dates** (`infobox.mjs`): the day from the infobox where Wikidata only knows the year, and the year the article gives. Casts and directors come from there too when Wikidata has none.

"Film" there includes television films and specials, and short films (`NARROWER` in `wikidata.mjs`): High School Musical, A Charlie Brown Christmas, Sherlock Jr.

Two more things are kept for search and lists. Other names (`aliases.mjs`): Zootropolis is Zootopia, Letterboxd's Se7en is Seven, and Унесённые призраками is Spirited Away. They come from Wikidata, in about 30 languages, and from Wikipedia. `scripts/names.mjs` keeps the ones found after the last export in `catalog/names.json` and installs them as chunks of their own. Languages (`languageOf` in `genres.mjs`): a film in Korean is under Korean, as a row in `title_genres` that isn't one of its own genres. English isn't listed, being most of the catalog.

Useful options (see `scripts/ingest/index.mjs`):

```bash
npm run ingest -- --movies --from 2020 --to 2027      # refresh recent movies only
npm run ingest -- --min-sitelinks 6                   # a bigger, less selective movie catalog
npm run ingest -- --min-sitelinks 5 --read-by 30      # those too, but only if 30 people a day read about them (what the live catalog has)
npm run ingest -- --shows --min-weight 50 --show-details 3000
npm run ingest -- --wikipedia                         # fill in missing summaries (resumes)
npm run ingest -- --aliases                           # the other names titles go by, for search and imports (resumes)
npm run ingest -- --posters                           # free posters linked from Wikidata
npm run snapshot                                      # refresh web/data/snapshot.json
node scripts/series.mjs                               # refresh web/data/series.json, the film series
node scripts/import-mysql.mjs                         # data/kinora.db from catalog/mysql/, to add to the catalog the repository has
node scripts/fill-summaries.mjs                       # summaries that are missing, straight into catalog/mysql/ (no database needed)
node scripts/names.mjs                                # more names titles go by, for search, without a new export
node scripts/lists.mjs                                # refresh the checklists (also after each Oscars) and add daily puzzles; --show prints them
```

Between full builds the live site keeps up by itself: once a day the deploy workflow runs `scripts/fresh.mjs`, which asks
Wikidata and Wikipedia for films released in the last four months or still to come, and adds what's new to the live
database (`install.php`, step `fresh`). Films already there get their new date, summary and poster; everything else about
them stays. The 300 best known shows that changed on TVmaze this week (`catalog/shows.json`) get their new seasons and
episodes. Titles without a poster are looked up again, and those in `catalog/posters.json` (posters from other
Wikipedias, with their credit) get theirs. Films whose title Wikidata has wrong are in `catalog/titles.json`: add one
there and run `node scripts/names.mjs --chunk`, and the next deploy puts it right (`scripts/titles.mjs`). If a source doesn't answer, the site goes on with the films it has.

Set `KINORA_CONTACT` to a URL or email address of your own so the APIs' operators can reach you, as Wikimedia's user-agent policy asks. Behind an HTTPS proxy, run with `NODE_USE_ENV_PROXY=1`.

### API

The server (`server/index.mjs`, no dependencies, Node ≥ 22.13 for built-in SQLite) serves the web app, a read-only JSON API and library sync. CORS is open, so the extension and other front ends can use it.

| Endpoint | |
|---|---|
| `GET /api/meta` | Counts, build time, sources and licenses |
| `GET /api/search?q=&types=movie,tv&page=` | Search over titles, original titles, directors and cast. Forgives spacing, punctuation, a release year and typos (`web/js/match.js`, and `web/api/search.php` for PHP). `typos=0` keeps only what matches as typed. 40 titles at a time, 400 at most |
| `GET /api/section/:type/:key` | Movies: `popular`, `recent`, `upcoming`, `acclaimed`, `classics`. Shows: `popular`, `airing`, `top_rated`, `recent`, `classics` |
| `GET /api/discover/:type?genre=&language=&about=&sort=` | Sort by `popularity`, `newest`, `oldest`, `title` or `rating`. `about`: words of which one is in the description |
| `GET /api/title/:id` | Full record, recommendations, external links, attribution |
| `GET /api/find/imdb/:tt` | IMDb ID → title (used by the extension's IMDb button) |
| `POST /api/poll` | Party polls: `create`, `get`, `vote`, `add`, `open` and `delete`, described in `web/api/poll.php` (`server/polls.mjs` for Node) |
| `GET /api/calendar/:code` | A poll's party as a calendar file |
| `GET /film/:id`, `/poll/:code`, `/list?n=&f=`, `/match?n=&r=`, `/puzzle` | Shared links: a page with a name and poster for link previews, which then opens the app (`web/api/open.php`, `server/open.mjs`) |
| `GET /film/:id`, `/person/:id`, `/genre/:name`, `/films`, `/puzzle`, `/sitemap.xml` | PHP only: pages with their content in them, for search engines. The app starts on them and takes over |
| `POST /api/sync` | Synced libraries: `create`, `pull`, `push` and `delete`, described in `web/api/sync.php` |

### How the app picks a catalog

Settings → Catalog → Source, set to **Automatic** by default:

1. The Kinora catalog, if a server answers on the same site or at the URL you enter in Settings.
2. TMDB, if you've saved your own key.
3. The bundled snapshot of the catalog's top titles.
4. The tiny built-in demo set, as a last resort.

Library entries remember which catalog they came from, so switching sources never breaks your list.

## Hosting it as a static site

Any plain web host works (InfinityFree, GitHub Pages, Netlify, ...): with no server, the app uses the bundled catalog
(`web/data/snapshot.json`, about 1,300 of the most popular titles and 4,300 people) and loads posters and photos
straight from Wikimedia and TVmaze.

```bash
npm run snapshot      # optional: refresh the bundled catalog from your database
npm run build:site    # → dist/site/ and dist/kinora-site.zip
```

The build uses one development dependency, esbuild, which `npm run build:site` installs by itself.

Upload the **contents** of `dist/site/` (or the zip, extracted) into the host's public folder. On InfinityFree that is
`htdocs`: delete the placeholder files there first, then upload with the control panel's Online File Manager or an FTP
client (host `ftpupload.net`, your `if0_...` account name and FTP password, folder `<your domain>/htdocs`, e.g. `kinora.xo.je/htdocs`). The included
`.htaccess` sets file types, compresses text and keeps the offline cache fresh. InfinityFree's free subdomains have HTTPS
from the start; your own domain needs the host's free SSL certificate first.

Browsers keep `http://` and `https://` data apart, so the app moves visitors to HTTPS itself and takes their library along
(`web/js/move.js`). It only does so when HTTPS answers with a valid certificate, and leaves the old copy in place. Don't use a
server redirect on a site that already has visitors on `http://`: their libraries would stay behind.

**Automatic deploys.** `.github/workflows/deploy-site.yml` builds the site and uploads it to `htdocs` over FTP whenever
the web app changes on `main` (or on demand from the Actions tab). Add two repository secrets first, under Settings →
Secrets and variables → Actions: `FTP_USERNAME` (your `if0_...` account) and `FTP_PASSWORD` (the FTP password from the
InfinityFree control panel). It checks every file's size on the server and re-sends any that arrived empty, and
switches visitors to the new version only once everything else is in place.

### Search engines and busy days

- **Pages:** the app lives after a `#`, which search engines ignore, so `web/api/open.php` serves films, people and genres at addresses of their own, with the content already in the page. The address changes to the app's `#/…` at the first tap.
- **What's listed:** well-known films and people with a text and a picture (`LISTED_FILM`, `LISTED_PERSON`). Others open normally but ask not to be indexed.
- **Address:** `KINORA_URL=https://… npm run build:site` names the site's own address for search engines and link previews, and points `robots.txt` to the sitemap.
- **Ready-made answers:** `web/api/cache.php` keeps catalog answers in `api/cache/` (at most 4096 files). An answer there never opens the database, and an old one is served when the database doesn't answer. Browsers keep answers for an hour.
- **Typos:** `web/api/near.php` keeps what typos are compared with as text files in the same folder (about 50 MB), written by the first misspelled search after the catalog changes, which takes a second longer.
- **Tests:** `KINORA_PAGES_URL=http://127.0.0.1:8788 node --test tests/pages.test.mjs`, with the PHP API running as below.

### The full catalog on PHP + MySQL hosting

Hosts like InfinityFree can't run Node, but they do run PHP with MySQL. `web/api/` is a PHP version of the catalog API
(same routes and JSON as `server/index.mjs`), and `npm run export:mysql` writes the catalog as compressed SQL chunks to
`catalog/mysql/` (committed, about 43 MB). With a `MYSQL_PASSWORD` repository secret, the deploy workflow:

1. writes `api/config.php` from the secret (never committed; `.htaccess` keeps it and the data from being served),
2. uploads the chunks to `api/data/<version>/` and checks every file's size on the server,
3. drives `api/install.php` from a headless browser: one chunk per request into staging tables, a row-count check,
   a small table for search (`finder`), then a single `RENAME TABLE` that swaps the new catalog in. It only runs when the data version changed,
4. asks the live API for its totals and fails the run if they don't match the catalog.

The site then searches and browses all titles and people; the bundled catalog remains the fallback if the API is
unreachable. Answers are kept on the device: a page seen in the last day opens from the saved copy and is refreshed in
the background, and older copies are used when there's no connection. The database takes about 280 MB, and twice that during an install. Rows are written in the order of
their keys, without which it would be a third more. To test locally: copy `web/api/config.sample.php` to `config.php`, then
`php -S 127.0.0.1:8788 -t web tests/php-router.php`.

## Browser extension

```bash
npm ci && npm run build:ext    # writes dist/extension/ and dist/kinora-extension.zip
```

Then open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick `dist/extension/`. For a Kinora on your own computer: `KINORA_SITE=http://localhost:8787 npm run build:ext`.

**What it does.** As soon as a video of 40 minutes or more (you can change that) has loaded in the tab you're looking at, playing or not, or one of 18 to 40 minutes has really played for half a minute, it reads what the page says about it (structured data, the player's labels, media session, page title, address) and looks that up in the catalog; the length and year tell films of the same name apart. With a match it asks "Are you watching this?"; without one, "What are you watching?" with a search. Then:

- Playing makes a title Watching, and the time is saved every three minutes, on pause and on leaving.
- The end (96% while playing, 90% when they leave) makes a film Watched, or counts the episode. Only if a fifth of it really played; after a jump to the end it asks instead.
- A film already watched stays Watched and counts as seen again. Every change offers Undo, and a film that just ended can be rated on the card.
- While a video fills the screen, nothing about the end covers it: "Marked as watched", the rating and "Did you finish it?" wait until full screen is left, also when the next episode is playing by then or the page has changed.
- Starting in the middle of a show counts the episodes before it, as ticking one on its page does.
- The page you watch on is saved with the title (`link`, without tokens and passwords), so Continue is in the popup, on the title's page and under the film on Home, on every device the library syncs to. It goes when the title is finished.
- **Reminders:** between 5 and 10 PM, at most one notification a day about something you haven't touched for three days, three times at most, a week apart. Continue on it opens the page.
- **Settings** (from the popup): the length from which it asks at once, shorter videos, where the card shows, reminders, links, and the sites it never asks on.
- When a video starts well before the place where you stopped, on the same site or another, the card offers to continue there. That place is kept until ten minutes have been watched from the earlier one, or you press Start over. (No jump button on Netflix, whose player breaks when anything else moves it.)
- **Track without asking** (in Settings, off at first): when the name, the length and the year, or for a show the episode, all agree and no other title fits, it starts by itself after half a minute of playing. The card then only offers Undo.
- The toolbar button counts shows with an episode that came out after you had seen them all. It looks every six hours, and opening the popup clears it.
- **Recognize videos together** (on at first): once you've confirmed a video and watched a fifth of it, Kinora's server learns what it is. After three people on three networks said the same about a video of that length, and no more than one in four something else, the next person gets it as the question. It's never tracked on that alone. See `web/api/watched.php`.
- Disney+ is followed by the time on its progress bar, because its video's own clock is wrong.
- Where a site plays every episode at the same address, it asks whether this is the next one.
- The next time, the same video isn't asked about, nor the next episode of a show on the same site. "Not a movie or show" and "Never ask on this site" are remembered too. On video-sharing sites, a video without a match is only asked about from 40 minutes.

**Whose library.** The one on kinora.xo.je in the same browser. `src/bridge.js` runs on the site inside a hidden frame (an offscreen document) and saves there with the site's own `store.js`; the site then syncs as usual, so the extension never handles a sign-in. When the host's visitor check has run out, a Kinora tab opens in the background for a few seconds. What can't be saved waits in the extension.

**What leaves the browser.** For a video of 40 minutes or more that has loaded, or a shorter long one that's playing, the names on its page that might be its title (up to six), to Kinora's own search. With **Recognize videos together** on, also a hash of the video's address and its length, and once you've confirmed and watched it, the title, with a random number that differs per video. The server adds a hash of your network that only works for that video. Addresses on a home network and front pages are left out. Nothing about other pages, and nothing on sites set to never ask.

| File in `extension/src/` | |
|---|---|
| `watch.js` | on every page: finds the playing video, reads the page, holds the card |
| `clues.js`, `pick.js` | from a page's words to a catalog title, or no guess |
| `rules.js` | what watching does to the library |
| `background.js`, `kinora.js` | follows each tab, asks, saves; the line to the hidden frame |
| `bridge.js` | the side that runs on Kinora |
| `ask.js`, `card.js`, `popup.js` | the questions, over the page and in the toolbar popup |

## Project layout

```
web/
  index.html, manifest.webmanifest, sw.js   app shell, PWA manifest, offline cache
  css/app.css                               all styling (dark and light themes)
  js/store.js                               library, settings, activity, scores, import/export
  js/api.js                                 catalog providers: Kinora server, TMDB, demo
  js/move.js                                takes a library along from the http address to https
  js/account.js                             accounts: Firebase sign-in and the account's copy
  js/sync.js, js/merge.js                   library sync: when and how, and merging two copies
  js/saved.js                               catalog answers kept on the device, for repeat visits and offline
  js/boot.js                                runs first: theme, first requests, recovery when a file arrives empty
  fonts/                                    Archivo (SIL Open Font License), served by the site itself
  js/match.js                               search matching: spacing, years, typos, ranking
  js/seed.js                                demo catalog
  js/ui.js                                  DOM helper, cards, entry editor, toasts
  js/views/*.js                             home, browse, search, detail, library, stats, settings
extension/
  manifest.json, card.html, popup.*, src/    see Browser extension
server/
  db.mjs                                    SQLite schema, upserts, provenance, full-text index
  index.mjs                                 API + static server
scripts/
  ingest/                                   wikidata.mjs, wikipedia.mjs, tvmaze.mjs, genres.mjs, http.mjs
  serve.mjs, build-extension.mjs
ios/      the iPhone and iPad app, see ios/README.md
tests/    run with npm test, and on every pull request (.github/workflows/tests.yml)
```

## Design

One purpose and one main button per screen; everything else is one tap away.

- **Look:** a plain black or white page, one typeface (Archivo), and posters as the only color. The accent is for the logo and switches.
- **Navigation:** Home, Search and Library. Settings is the last tab on phones and at the top right on computers.
- **Posters** are plain links with a tick once watched. Actions live on the film's own page, never on rows or grids.
- **Film and person pages:** picture, name, facts, one next step and a "…" menu. Crew, facts, links and sources are under a closed "Details" part (`fold` in `web/js/ui.js`).
- **Posters are 210 to 280 px wide**, so layouts keep them small enough to stay sharp.

Rows without data are hidden. Run `npm run ingest -- --extended` (opt-in) to add Wikidata's staff, studios, source material, sequels, MPA ratings, budgets, critic scores and streaming links to the title pages.

Titles without artwork get a generated poster: genre palette, layout, title, year and director.
