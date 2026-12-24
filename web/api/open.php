<?php
// Pages with an address of their own (web/.htaccess sends them here). The app lives after a # that never reaches the
// server, so without these a search engine would see one empty page, and a message app would show every link the same.
//   /film/Q44578  /person/tom-hanks  /genre/drama  /films  /puzzle   for people and search engines: the app's own page
//                                    with the content already in it. The app starts on it and takes over (js/main.js).
//   /sitemap.xml                     the list of those pages that's given to search engines
//   /list?n=Name&f=44578.t82  /poll/CODE  /match?n=Name&r=…  /film/tvm82   links to send to someone (js/share.js): a
//                                    name and poster for the preview, then on to the app. Not for search engines.
// server/open.mjs does the links for Node.
declare(strict_types=1);

// What search engines are asked to list: well-known films and people with a text and a picture. Tens of thousands of
// thin pages would count against the site, and every visit by a crawler takes from the host's daily limit.
const LISTED_FILM = "type = 'movie' AND popularity >= 75 AND poster IS NOT NULL AND CHAR_LENGTH(overview) >= 200";
const LISTED_PERSON = 'score >= 1200 AND photo IS NOT NULL AND CHAR_LENGTH(bio) >= 150';
const PAGE_HOURS = 24;

function open_link(string $path): void {
  $title = 'Kinora'; $about = 'Keep track of the movies you watch.'; $image = ''; $to = '/';
  if ($path === 'sitemap') open_sitemap();
  if (open_route($path)) open_page($path);
  if (preg_match('#^film/tvm(\d{1,12})$#D', $path, $m)) {
    $id = "tv:tvm{$m[1]}";
    $to = "/#/title/$id";
    $r = q1('SELECT title, year, overview, description, poster FROM {T}titles WHERE id = ?', [$id]);
    if ($r) {
      $title = $r['title'] . ($r['year'] ? " ({$r['year']})" : '');
      $about = (string)($r['overview'] ?: $r['description']);
      $image = (string)$r['poster'];
    }
  } elseif ($path === 'list') {
    $name = is_string($_GET['n'] ?? null) ? mb_substr(trim($_GET['n']), 0, 60) : '';
    $f = is_string($_GET['f'] ?? null) ? implode('.', array_slice(preg_grep('/^t?\d{1,12}$/D', explode('.', $_GET['f'])), 0, 100)) : ''; // the whole parts, as in js/share.js
    $to = '/#/shared?' . http_build_query(['n' => $name, 'f' => $f], '', '&', PHP_QUERY_RFC3986);
    $ids = array_map(fn($x) => $x[0] === 't' ? 'tv:tvm' . substr($x, 1) : "movie:Q$x", $f === '' ? [] : explode('.', $f));
    [$names, $image] = open_titles($ids);
    $title = $name ?: 'A list of films';
    $about = count($ids) . (count($ids) === 1 ? ' title: ' : ' titles: ') . $names;
  } elseif (preg_match('#^poll/([0-9A-HJKMNP-TV-Z]{8})$#D', $path, $m)) {
    require_once __DIR__ . '/poll.php';
    $to = "/#/poll/{$m[1]}";
    poll_tables();
    $p = poll_read($m[1], '');
    if ($p) {
      [$names, $image] = open_titles($p['films']);
      $title = "{$p['name']}: vote on what to watch";
      $about = $names;
    }
  } elseif ($path === 'match') {
    $name = is_string($_GET['n'] ?? null) ? mb_substr(trim($_GET['n']), 0, 30) : '';
    $r = is_string($_GET['r'] ?? null) ? implode('.', array_slice(preg_grep('/^[1-9a][0-9a-z]{1,8}$/D', explode('.', $_GET['r'])), 0, 250)) : '';
    $to = '/#/match?' . http_build_query(['n' => $name, 'r' => $r], '', '&', PHP_QUERY_RFC3986);
    $title = $name === '' ? 'Do we like the same films?' : "Do you and $name like the same films?";
    $about = 'Compare your film ratings on Kinora. No account needed.';
  }
  $e = 'esc';
  $about = shorten($about, 200);
  $js = json_encode($to, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES);
  header('Content-Type: text/html; charset=utf-8');
  header('Cache-Control: no-cache');
  echo '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>', $e($title), '</title><meta name="robots" content="noindex"><meta name="description" content="', $e($about), '">',
    '<meta property="og:site_name" content="Kinora"><meta property="og:type" content="website"><meta property="og:title" content="', $e($title), '">',
    '<meta property="og:description" content="', $e($about), '">',
    $image !== '' ? '<meta property="og:image" content="' . $e($image) . '">' : '',
    '<meta name="twitter:card" content="summary"><style>body{background:#0e0e10;color:#fff;font:16px sans-serif;padding:24px}a{color:inherit}</style>',
    '<script>location.replace(', $js, ')</script></head><body><a href="', $e($to), '">', $e($title), ' on Kinora</a></body></html>';
  exit;
}

/** The first few names, and the first poster, of some titles. */
function open_titles(array $ids): array {
  if (!$ids) return ['', ''];
  $rows = [];
  foreach (q('SELECT id, title, poster FROM {T}titles WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')', $ids) as $r) $rows[$r['id']] = $r;
  $rows = array_values(array_filter(array_map(fn($id) => $rows[$id] ?? null, $ids)));
  $posters = array_values(array_filter(array_column($rows, 'poster')));
  return [implode(', ', array_slice(array_column($rows, 'title'), 0, 5)), $posters[0] ?? ''];
}

function esc(?string $s): string { return htmlspecialchars((string)$s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }
function shorten(string $s, int $most): string {
  $s = trim(preg_replace('/\s+/u', ' ', $s) ?? $s);
  return mb_strlen($s) > $most ? rtrim(mb_substr($s, 0, $most - 1), ' ,.;:') . '…' : $s;
}
function slug(string $name): string { return trim(preg_replace('/[^a-z0-9]+/', '-', strtolower(str_replace('&', 'and', $name))), '-'); }

/** Where in the app a page belongs, or null when it isn't one of these pages. */
function open_route(string $path): ?string {
  if (preg_match('#^film/(Q\d{1,12})$#D', $path, $m)) return "/title/movie:{$m[1]}";
  if (preg_match('#^person/([a-z0-9-]{1,150})$#D', $path, $m)) return "/person/person:{$m[1]}";
  if (preg_match('#^genre/([a-z0-9-]{1,80})$#D', $path)) return '/genres'; // open_page() finds the genre's own name
  return ['films' => '/browse?section=popular', 'puzzle' => '/puzzle'][$path] ?? null;
}

function open_page(string $path): void {
  Cache::start("page/$path", PAGE_HOURS * 3600, 'no-cache');
  $route = open_route($path);
  $page = match (explode('/', $path)[0]) {
    'film' => film_page(substr($route, 7)),
    'person' => person_page(substr($route, 8)),
    'genre' => genre_page(substr($path, 6)),
    'films' => films_page(),
    'puzzle' => ['title' => 'Guess today’s film: a daily movie puzzle · Kinora', 'about' => 'One blurred poster, six guesses, and a new film every day. Free, with no account needed.', 'listed' => true,
      'html' => '<header class="page-head"><h1>Guess today’s film</h1></header><p class="muted">One blurred poster, six guesses. A new film every day.</p>'],
  };
  if (!$page) {
    http_response_code(404);
    echo_page(open_html($path, $route, ['title' => 'Not found · Kinora', 'about' => '', 'html' => '<header class="page-head"><h1>Page not found</h1></header><p class="muted">The link may be old or mistyped.</p>']));
  }
  $html = open_html($path, $page['route'] ?? $route, $page);
  Cache::store('text/html; charset=utf-8', $html);
  echo_page($html);
}
function echo_page(string $html): void {
  header('Content-Type: text/html; charset=utf-8');
  header('Cache-Control: no-cache');
  echo $html;
  exit;
}

/** The database didn't answer: the app itself, which can still show its bundled films. Search engines come back later. */
function open_unavailable(string $path): void {
  $route = open_route($path);
  if (!$route) return;
  http_response_code(503);
  header('Retry-After: 3600');
  try { echo_page(open_html($path, $route, ['title' => 'Kinora', 'about' => '', 'html' => ''])); } catch (Throwable $e) { /* not even index.html */ }
}

/** The site's own address, which the build puts in index.html (KINORA_URL). Pages name it, so http and https count as one. */
function site_url(string $template): string {
  if (preg_match('#<link rel="canonical" href="(https?://[^"/]+)/"#', $template, $m)) return $m[1];
  $host = (string)($_SERVER['HTTP_HOST'] ?? '');
  return 'https://' . (preg_match('/^[\w.-]+(:\d+)?$/D', $host) ? $host : 'localhost');
}
function template(): string {
  $html = (string)@file_get_contents(__DIR__ . '/../index.html');
  if (!str_contains($html, '<!--about-->') || !str_contains($html, '<div id="app"></div>')) throw new RuntimeException('index.html is missing or incomplete');
  return $html;
}

/** index.html with this page's name, description and content in it. */
function open_html(string $path, string $route, array $p): string {
  $t = template();
  $site = site_url($t);
  $about = shorten($p['about'], 160);
  $json = fn($data) => json_encode($data, JSON_HEX_TAG | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
  $image = ($p['image'] ?? '') ?: "$site/icons/share.png";
  $head = '<title>' . esc($p['title']) . '</title>'
    . ($about !== '' ? "\n  <meta name=\"description\" content=\"" . esc($about) . '">' : '')
    . (empty($p['listed']) ? "\n  <meta name=\"robots\" content=\"noindex\">" : "\n  <link rel=\"canonical\" href=\"" . esc("$site/$path") . '">')
    . "\n  <meta property=\"og:site_name\" content=\"Kinora\"><meta property=\"og:type\" content=\"" . ($p['kind'] ?? 'website') . '"><meta property="og:title" content="' . esc($p['name'] ?? $p['title']) . '"><meta property="og:description" content="' . esc($about) . '"><meta property="og:image" content="' . esc($image) . '">'
    . "\n  <meta name=\"twitter:card\" content=\"" . (empty($p['image']) ? 'summary_large_image' : 'summary') . '">'
    . "\n  <meta name=\"kinora-page\" content=\"" . esc($route) . '">'
    . (isset($p['data']) ? "\n  <script type=\"application/json\" id=\"kinora-data\" data-url=\"" . esc($p['data'][0]) . '">' . $json($p['data'][1]) . '</script>' : '')
    . (isset($p['about_it']) ? "\n  <script type=\"application/ld+json\">" . $json(['@context' => 'https://schema.org'] + $p['about_it'] + ['url' => "$site/$path"]) . '</script>' : '');
  $body = '<div id="app"><header class="topbar"><a class="brand" href="/"><span class="brand-mark" aria-hidden="true"></span>Kinora</a></header>'
    . '<main class="main"><div class="page ' . ($p['class'] ?? '') . '">' . $p['html'] . '</div></main></div>';
  $t = preg_replace_callback('#<!--about-->.*<!--/about-->#s', fn() => $head, $t);
  // The files are named from the top of the site, and this page is a level down.
  $t = preg_replace_callback('#(<(?:link|script)\b[^>]*? (?:href|src)=")(?!/|https?:)#', fn($m) => $m[1] . '/', $t);
  $t = preg_replace('#(url\(["\']?)(fonts|icons)/#', '$1/$2/', $t); // the styles are in the page (scripts/build-site.mjs)
  return str_replace('<div id="app"></div>', $body, $t);
}

// ---- the parts of a page, in the app's own classes, so nothing moves when it takes over ----
function film_card(array $m, bool $soon = false): string {
  $name = $m['title'] . ($m['year'] ? " ({$m['year']})" : '');
  return '<a class="card" href="/film/' . esc(substr($m['id'], 6)) . '" title="' . esc($name) . '"><span class="card-art"><span class="poster" style="display:block">'
    . ($m['poster'] !== '' ? '<img src="' . esc($m['poster']) . '" alt="' . esc($name) . '"' . ($soon ? '' : ' loading="lazy"') . ' decoding="async">' : esc($name)) . '</span></span></a>';
}
function film_row(string $title, array $films): string {
  $films = array_values(array_filter($films, fn($m) => $m['type'] === 'movie'));
  return $films ? '<section class="shelf rail"><header class="shelf-head"><h2>' . esc($title) . '</h2></header><div class="rail-body"><div class="rail-track">' . implode('', array_map('film_card', array_slice($films, 0, 20))) . '</div></div></section>' : '';
}
function person_link(?string $id, string $name): string {
  return $id && preg_match('/^person:[a-z0-9-]+$/D', $id) ? '<a href="/person/' . substr($id, 7) . '">' . esc($name) . '</a>' : esc($name);
}
function genre_links(array $names): string { return implode(', ', array_map(fn($g) => '<a href="/genre/' . slug($g) . '">' . esc($g) . '</a>', $names)); }
function facts_table(array $rows): string {
  return '<dl class="spec">' . implode('', array_map(fn($r) => '<div class="spec-row"><dt>' . esc($r[0]) . '</dt><dd>' . $r[1] . '</dd></div>', array_values(array_filter($rows, fn($r) => $r[1] !== '')))) . '</dl>';
}
/** Where a picture comes from, linked to its page at Wikimedia, which has its author and license. As pictureCredit() in web/js/ui.js. */
function picture_credit(string $url, string $credit): string {
  if ($url === '') return '';
  if (!preg_match('#^https://upload\.wikimedia\.org/wikipedia/(\w+)/(?:thumb/)?\w/\w\w/([^/?]+)#', $url, $m)) return esc($credit ?: (str_starts_with($url, 'https://static.tvmaze.com/') ? 'Via TVmaze' : ''));
  return '<a href="' . esc('https://' . ($m[1] === 'commons' ? 'commons.wikimedia' : "$m[1].wikipedia") . ".org/wiki/File:$m[2]") . '" rel="noopener">' . esc($credit ?: 'Via Wikimedia') . '</a>';
}
function long_date(string $d): string {
  $t = preg_match('/^\d{4}-\d{2}-\d{2}$/D', $d) ? strtotime($d) : false;
  return $t === false ? $d : gmdate('F j, Y', $t);
}

function film_page(string $id): ?array {
  $r = q1('SELECT * FROM {T}titles WHERE id = ?', [$id]);
  if (!$r) return null;
  $m = array_merge(to_media($r, true), ['recommendations' => recommendations($r)]); // the same as /api/title/:id
  $listed = (bool)q1('SELECT 1 AS x FROM {T}titles WHERE id = ? AND ' . LISTED_FILM, [$id]);
  $name = $m['title'] . ($m['year'] ? " ({$m['year']})" : '');
  $directors = array_values(array_filter($m['crew'], fn($c) => $c['role'] === 'Director'));
  $by = implode(', ', array_map(fn($c) => person_link($c['personId'], $c['name']), $directors));
  $time = $m['runtime'] ? trim(($m['runtime'] >= 60 ? intdiv($m['runtime'], 60) . 'h ' : '') . ($m['runtime'] % 60 ? $m['runtime'] % 60 . 'm' : '')) : '';
  $cast = array_slice($m['cast'], 0, 12);
  $x = (array)$m['extra'];
  $people = fn($list) => array_map(fn($c) => ['@type' => 'Person', 'name' => $c['name']], array_values($list));
  return [
    'title' => "$name: cast, story and similar films · Kinora", 'name' => $name, 'about' => $m['overview'], 'image' => $m['poster'], 'kind' => 'video.movie', 'listed' => $listed, 'class' => 'film',
    'data' => ["/api/title/$id", $m],
    'about_it' => array_filter(['@type' => 'Movie', 'name' => $m['title'], 'image' => $m['poster'], 'description' => shorten($m['overview'], 300), 'datePublished' => $m['date'],
      'duration' => $m['runtime'] ? "PT{$m['runtime']}M" : '', 'genre' => $m['genres'], 'director' => $people($directors), 'actor' => $people($cast),
      'sameAs' => array_values(array_filter([$m['links']['imdb'], $m['links']['wikipedia'], $m['links']['wikidata']]))]),
    'html' => '<section class="film-head"><div class="film-art"><div class="poster poster-lg">' . ($m['poster'] !== '' ? '<img src="' . esc($m['poster']) . '" alt="' . esc("$name poster") . '">' : '') . '</div></div>'
      . '<div class="film-copy"><h1 class="title">' . esc($m['title']) . '</h1><p class="facts">' . implode(' · ', array_filter([(string)$m['year'], $time])) . ($by ? "<span class=\"by\">$by</span>" : '') . '</p>'
      . '<p class="media-desc">' . esc($m['overview']) . '</p></div></section>'
      . ($cast ? '<section class="shelf"><header class="shelf-head"><h2>Cast</h2></header><div class="people-grid row-scroll">' . implode('', array_map(function ($c) {
          $face = '<span class="person-face" style="display:block">' . (($c['photo'] ?? '') !== '' ? '<img src="' . esc($c['photo']) . '" alt="' . esc($c['name']) . '" loading="lazy">' : '') . '</span>'
            . '<span class="person-name">' . esc($c['name']) . '</span><span class="person-sub">' . esc($c['character'] ?? '') . '</span>';
          return ($c['personId'] ?? '') !== '' ? '<a class="person-card" href="/person/' . esc(substr($c['personId'], 7)) . "\">$face</a>" : "<div class=\"person-card\">$face</div>";
        }, $cast)) . '</div></section>' : '')
      . film_row('More like this', $m['recommendations'])
      . '<section class="shelf"><header class="shelf-head"><h2>Details</h2></header>' . facts_table([
        ['Genres', genre_links([...$m['genres'], ...array_diff($m['subgenres'], $m['genres'])])], ['Release date', esc(long_date($m['date']))],
        ['Studios', esc(implode(', ', (array)($x['studios'] ?? [])))], ['Country', esc(implode(', ', (array)($x['countries'] ?? [])))],
        ['Poster', picture_credit($m['poster'], $m['posterCredit'])],
        ['Source', implode(', ', array_map(fn($s) => '<a href="' . esc($s['sourceUrl'] ?: ($s['url'] ?? '')) . '" rel="noopener">' . esc($s['name']) . '</a>' . (isset($s['license']) ? ' (' . esc($s['license']) . ')' : ''), $m['sources']))],
      ]) . '</section>',
  ];
}

function person_page(string $id): ?array {
  $p = person_detail($id); // the same as /api/person/:id
  if (!$p) return null;
  $listed = (bool)q1('SELECT 1 AS x FROM {T}people WHERE id = ? AND ' . LISTED_PERSON, [$id]);
  $films = array_values(array_filter($p['knownFor'], fn($m) => $m['type'] === 'movie'));
  $credits = [];
  foreach ($p['credits'] as $c) if ($c['media']['type'] === 'movie') $credits[$c['media']['id']] ??= $c;
  $about = $p['bio'] !== '' ? $p['bio'] : trim("{$p['name']}. {$p['description']}") . ($films ? '. Known for ' . implode(', ', array_column(array_slice($films, 0, 4), 'title')) . '.' : '');
  return [
    'title' => "{$p['name']}: films and biography · Kinora", 'name' => $p['name'], 'about' => $about, 'image' => $p['photo'], 'kind' => 'profile', 'listed' => $listed, 'class' => 'film person',
    'data' => ["/api/person/$id", $p],
    'about_it' => array_filter(['@type' => 'Person', 'name' => $p['name'], 'image' => $p['photo'], 'description' => $p['description'], 'birthDate' => $p['born'], 'deathDate' => $p['died'], 'sameAs' => array_values(array_filter($p['links']))]),
    'html' => '<section class="film-head"><div class="film-art"><div class="person-face">' . ($p['photo'] !== '' ? '<img src="' . esc($p['photo']) . '" alt="' . esc($p['name']) . '">' : '') . '</div></div>'
      . '<div class="film-copy"><h1 class="title">' . esc($p['name']) . '</h1><p class="facts">' . esc($p['description']) . '</p><p class="media-desc">' . esc($p['bio']) . '</p></div></section>'
      . film_row('Known for', $films)
      . ($credits ? '<section class="shelf"><header class="shelf-head"><h2>Filmography</h2></header><ul class="credit-list">' . implode('', array_map(fn($c) => '<li><a href="/film/' . esc(substr($c['media']['id'], 6)) . '">' . esc($c['media']['title']) . '</a> <span class="muted">' . esc(implode(' · ', array_filter([(string)$c['media']['year'], $c['character'] ?: $c['role']]))) . '</span></li>', array_slice(array_values($credits), 0, 100))) . '</ul></section>' : '')
      . '<section class="shelf"><header class="shelf-head"><h2>Details</h2></header>' . facts_table([
        ['Born', esc(implode(', ', array_filter([long_date($p['born']), $p['birthplace']])))], ['Died', esc(long_date($p['died']))], ['Photo', picture_credit($p['photo'], $p['photoCredit'])],
        ['Source', $p['links']['wikipedia'] ? '<a href="' . esc($p['links']['wikipedia']) . '" rel="noopener">Wikipedia</a> (CC BY-SA 4.0)' : ''],
      ]) . '</section>',
  ];
}

/** Every genre with at least ten films. */
function film_genres(): array {
  return array_column(q("SELECT g.genre FROM {T}title_genres g JOIN {T}titles t ON t.id = g.title_id WHERE t.type = 'movie' GROUP BY g.genre HAVING COUNT(*) >= 10 ORDER BY g.genre"), 'genre');
}
function genre_page(string $slug): ?array {
  $all = film_genres();
  $name = array_values(array_filter($all, fn($g) => slug($g) === $slug))[0] ?? null;
  if ($name === null) return null;
  $in = "type = 'movie' AND id IN (SELECT title_id FROM {T}title_genres WHERE genre = ?)";
  $popular = paged($in, [$name], 'popularity DESC', 1)['items'];
  $rated = paged("$in AND rating IS NOT NULL AND popularity >= 60", [$name], 'rating DESC, popularity DESC', 1)['items'];
  return [
    'route' => '/genre/' . rawurlencode($name), 'title' => "$name films: the most popular and best rated · Kinora", 'name' => "$name films", 'listed' => true, 'class' => 'genre-page',
    'about' => "The most popular and highest rated $name films, from " . implode(', ', array_column(array_slice($popular, 0, 3), 'title')) . ' and more. Keep track of the ones you’ve seen.',
    'html' => '<header class="page-head"><h1>' . esc($name) . '</h1></header>' . film_row('Popular', $popular) . film_row('Highest rated', $rated)
      . '<section class="shelf"><h2>Genres</h2><div class="name-list">' . implode('', array_map(fn($g) => '<a href="/genre/' . slug($g) . '">' . esc($g) . '</a>', $all)) . '</div></section>',
  ];
}
function films_page(): array {
  $popular = paged("type = 'movie' AND date <= ?", [today()], 'popularity DESC', 1)['items'];
  return [
    'title' => 'Popular films to watch, by genre · Kinora', 'name' => 'Popular films', 'listed' => true,
    'about' => 'Popular films and every genre from Action to Zombie. See who’s in them, find similar ones and keep track of what you’ve watched.',
    'html' => '<header class="page-head"><h1>Popular films</h1></header><div class="grid">' . implode('', array_map('film_card', $popular)) . '</div>'
      . '<section class="shelf"><h2>Genres</h2><div class="name-list">' . implode('', array_map(fn($g) => '<a href="/genre/' . slug($g) . '">' . esc($g) . '</a>', film_genres())) . '</div></section>',
  ];
}

function open_sitemap(): void {
  Cache::start('sitemap', PAGE_HOURS * 3600, 'no-cache');
  $site = site_url(template());
  $paths = ['', 'films', 'puzzle', ...array_map(fn($g) => 'genre/' . slug($g), film_genres())];
  foreach (q('SELECT id FROM {T}titles WHERE ' . LISTED_FILM . ' ORDER BY popularity DESC') as $r) if (preg_match('/^movie:(Q\d+)$/D', $r['id'], $m)) $paths[] = "film/{$m[1]}";
  foreach (q('SELECT id FROM {T}people WHERE ' . LISTED_PERSON . ' ORDER BY score DESC') as $r) $paths[] = 'person/' . substr($r['id'], 7);
  $xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n"
    . implode('', array_map(fn($p) => '<url><loc>' . esc("$site/$p") . "</loc></url>\n", $paths)) . '</urlset>';
  Cache::store('application/xml; charset=utf-8', $xml);
  header('Content-Type: application/xml; charset=utf-8');
  header('Cache-Control: no-cache');
  echo $xml;
  exit;
}
