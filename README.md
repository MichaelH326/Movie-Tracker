# Reeltrack

A clean, local-first tracker for movies, and for TV shows if you want them. It's in the spirit of MyAnimeList, AniList and Kitsu, but for film.

It ships as three things from one codebase:

- **Website**: a static app in `web/`, with no build step.
- **Installable app (PWA)**: install it from the browser; it works offline.
- **Browser extension** (Chrome/Edge/Brave, Manifest V3): a popup for quick adding and +1 episode, a right-click "Search Reeltrack", and a "Track" button on IMDb title pages.

## Movies first, shows when you want them

Shows are **off by default**. Until you turn on **Settings → Track TV shows**, the app is movies-only: browse, search, the library, stats and the extension show only movies. Turn shows on and you get a Movies/Shows switch, episode progress with one-click +1, and automatic completion at the last episode. Turning shows off again hides them but keeps your show entries.

## Features

- **Library** in the AniList style: Watching, Plan to watch, Completed (shown as "Watched" for movies), On hold and Dropped. Each status has a count, and you can filter, sort, switch between rows and a grid, and view favourites.
- **Entries**: status, score, episode progress, start and finish dates (filled in automatically), rewatch count, private notes and favourite.
- **Score formats**: 10 point, 10 point decimal, 100 point or 5 stars. Scores are stored precisely, so switching formats loses nothing.
- **Home**: summary numbers, a Continue watching list, Up next, trending titles and an activity feed.
- **Stats**: time watched, mean score, score distribution, top genres with average score, release decades, titles finished per month, highest rated and favourites.
- **Browse and search**: trending, popular, top rated, coming soon and in theaters (or airing now for shows), with genre and sort filters.
- **Your data**: everything is stored in your browser. You can export or import JSON. There is no account and no server.

## Data source

Reeltrack uses [TMDB](https://www.themoviedb.org/). Without a key it runs on a built-in demo catalog (36 movies and 12 shows), so it works straight away. For the full database, with posters, cast, trailers and recommendations:

1. Create a free account at themoviedb.org → Settings → API.
2. Paste the **API key** or the **API Read Access Token** into Reeltrack → Settings → Movie database.

The key is stored only in your browser.

> This product uses the TMDB API but is not endorsed or certified by TMDB.

## Run it

```bash
npm start            # http://localhost:5173 (zero-dependency static server)
npm test             # unit tests for the tracking logic
```

`web/` is plain static files (HTML, CSS and ES modules), so any static host works: GitHub Pages, Netlify, Cloudflare Pages and so on.

## Browser extension

```bash
npm run build:ext    # copies web/ into extension/app/
```

Then open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick the `extension/` folder.

The popup and the full app (opened from the popup, at `app/index.html`) share the same library. The IMDb button opens the title in Reeltrack; this needs a TMDB key to match IMDb IDs.

## Project layout

```
web/
  index.html, manifest.webmanifest, sw.js   app shell, PWA manifest, offline cache
  css/app.css                               all styling (dark and light themes)
  js/store.js                               library, settings, activity, scores, import/export
  js/api.js                                 TMDB client + demo catalog fallback
  js/seed.js                                demo catalog
  js/ui.js                                  DOM helper, cards, entry editor, toasts
  js/views/*.js                             home, browse, search, detail, library, stats, settings
extension/
  manifest.json, popup.*, background.js, content-imdb.*
scripts/  serve.mjs, build-extension.mjs
tests/    store.test.mjs
```

## Design notes

The design is dense and dark, close to a film program, not a marketing page. There is one accent colour, tungsten amber (a projector lamp), and status colours are kept for list states. Titles use Archivo Narrow, a condensed face like poster credit type; body text uses the platform's system font for density and speed. A light theme is in Settings.
