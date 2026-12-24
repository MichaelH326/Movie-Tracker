<?php
// Shared helpers for the PHP catalog API (index.php) and the data loader (install.php).
// Mirrors server/index.mjs and server/people.mjs so the app sees the same JSON from either server.
declare(strict_types=1);
require_once __DIR__ . '/cache.php';

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);

const PAGE_SIZE = 30;
const LIVE = 'k_';      // live tables
const STAGE = 'kn_';    // staging tables while a new catalog loads
const OLD = 'ko_';      // previous catalog, dropped after the swap
const TABLES = ['titles', 'title_genres', 'people', 'credits', 'sources', 'meta', 'finder'];
// Search reads every title for each query. finder has just the columns that takes, a tenth of the size. install.php makes it.
const FINDER_COLS = 'id, type, title, original_title, year, popularity, search_title, search_text';
// Finer genres (scripts/ingest/genres.mjs SUBGENRES); everything else in title_genres is a broad genre.
const SUBGENRES = ['Anime', 'Superhero', 'Martial Arts', 'Heist', 'Noir', 'Spy', 'Biopic', 'Musical', 'Sports', 'Coming-of-Age', 'Teen',
  'Romantic Comedy', 'Black Comedy', 'Satire & Parody', 'Buddy', 'Psychological', 'Political', 'Legal', 'Medical', 'Slasher', 'Supernatural',
  'Zombie', 'Vampire', 'Monster', 'Found Footage', 'Dystopian', 'Cyberpunk', 'Space', 'Time Travel', 'Disaster', 'Survival', 'Epic',
  'Period Piece', 'Fairy Tale', 'Pirates', 'Prison', 'Road Movie', 'Christmas', 'Silent', 'LGBTQ+', 'Food', 'Nature', 'Travel', 'Kids'];
// The language a title is in is a row there, too (LANGUAGES in the same file).
const LANGUAGES = ['Hindi', 'French', 'Japanese', 'Russian', 'Italian', 'Spanish', 'German', 'Korean', 'Chinese', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali',
  'Swedish', 'Polish', 'Danish', 'Norwegian', 'Finnish', 'Icelandic', 'Dutch', 'Portuguese', 'Persian', 'Arabic', 'Hebrew',
  'Turkish', 'Greek', 'Thai', 'Indonesian', 'Czech', 'Hungarian', 'Romanian', 'Serbian', 'Ukrainian'];
const SERIES = "IFNULL(subtype, '') NOT IN ('Talk Show', 'News', 'Game Show', 'Sports', 'Award Show', 'Variety', 'Panel Show')";

const LICENSES = [
  'wikidata' => ['name' => 'Wikidata', 'license' => 'CC0 1.0', 'url' => 'https://www.wikidata.org/wiki/Wikidata:Licensing'],
  'wikipedia' => ['name' => 'Wikipedia', 'license' => 'CC BY-SA 4.0', 'url' => 'https://en.wikipedia.org/wiki/Wikipedia:Copyrights'],
  'commons' => ['name' => 'Wikimedia Commons', 'license' => 'Per-file free license (credited per image)', 'url' => 'https://commons.wikimedia.org/wiki/Commons:Licensing'],
  'tvmaze' => ['name' => 'TVmaze', 'license' => 'CC BY-SA 4.0', 'url' => 'https://www.tvmaze.com/api#licensing'],
  'wikiposter' => ['name' => 'Wikipedia (poster)', 'license' => 'Poster image © its copyright holder; linked from Wikipedia', 'url' => 'https://en.wikipedia.org/wiki/Wikipedia:Non-free_content'],
  'tmdb' => ['name' => 'TMDB', 'license' => 'Images via the TMDB API; not endorsed or certified by TMDB', 'url' => 'https://www.themoviedb.org/'],
];

function config(): array {
  static $c = null;
  if ($c === null) {
    $file = __DIR__ . '/config.php';
    if (!is_file($file)) throw new RuntimeException('Catalog database not configured');
    $c = require $file;
  }
  return $c;
}

function db(): mysqli {
  static $db = null;
  if ($db === null) {
    $c = config();
    $db = new mysqli($c['host'], $c['user'], $c['password'], $c['database'], (int)($c['port'] ?? 3306));
    $db->set_charset('utf8mb4');
  }
  return $db;
}

/** Run a prepared query; params are bound as strings unless int/float. Returns all rows as assoc arrays. */
function q(string $sql, array $params = []): array {
  $sql = str_replace('{T}', LIVE, $sql);
  if (!$params) return db()->query($sql)->fetch_all(MYSQLI_ASSOC);
  $stmt = db()->prepare($sql);
  $types = '';
  foreach ($params as $p) $types .= is_int($p) ? 'i' : (is_float($p) ? 'd' : 's');
  $stmt->bind_param($types, ...$params);
  $stmt->execute();
  $res = $stmt->get_result();
  return $res ? $res->fetch_all(MYSQLI_ASSOC) : [];
}
/** Like q(), one row at a time as they arrive, for reading a whole table. Finish the loop before the next query. */
function rows(string $sql, array $params = []): Generator {
  $stmt = db()->prepare(str_replace('{T}', LIVE, $sql));
  if ($params) $stmt->bind_param(str_repeat('s', count($params)), ...$params);
  $stmt->execute();
  $res = $stmt->get_result();
  while ($r = $res->fetch_assoc()) yield $r;
  $res->free();
}
function q1(string $sql, array $params = []): ?array { $r = q($sql, $params); return $r[0] ?? null; }

function send(int $status, $body): void {
  http_response_code($status);
  header('Content-Type: application/json; charset=utf-8');
  header('Access-Control-Allow-Origin: *');
  Cache::headers($status === 200 ? Cache::control() : 'no-cache');
  $json = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
  if ($status === 200) Cache::store('application/json; charset=utf-8', $json);
  echo $json;
  exit;
}

function today(): string { return gmdate('Y-m-d'); }
function shift_years(int $n): string { return gmdate('Y-m-d', strtotime(($n >= 0 ? '+' : '') . $n . ' years')); }

/** Lower case, accents stripped, punctuation to spaces: the same shape as the exported search_* columns. */
function norm_text(string $s): string {
  if (!preg_match('/[^\x00-\x7f]/', $s)) return trim(preg_replace('/[^a-z0-9]+/', ' ', strtolower(str_replace('&', ' and ', $s)))); // plain ASCII: same result, much faster
  if (class_exists('Normalizer')) $s = preg_replace('/[\x{300}-\x{36f}]+/u', '', Normalizer::normalize($s, Normalizer::FORM_KD) ?: $s) ?? $s;
  elseif (function_exists('iconv')) { $t = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s); if ($t !== false) $s = $t; }
  $s = mb_strtolower(str_replace('&', ' and ', $s), 'UTF-8');
  return trim(preg_replace('/[^\p{L}\p{N}]+/u', ' ', $s) ?? '');
}
function terms(string $q, int $max = 8): array {
  $t = norm_text($q);
  return $t === '' ? [] : array_slice(explode(' ', $t), 0, $max);
}

function jdec(?string $s, bool $assoc = true) { return $s === null || $s === '' ? null : json_decode($s, $assoc); }
function int_or_zero($v): int { return $v === null ? 0 : (int)$v; }
function num($v) { return $v === null ? null : $v + 0; }

/** Photos for many people at once: [personId => photo]. */
function photos(array $ids): array {
  $ids = array_values(array_unique(array_filter($ids)));
  if (!$ids) return [];
  $rows = q('SELECT id, photo FROM {T}people WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')', $ids);
  $out = [];
  foreach ($rows as $r) $out[$r['id']] = $r['photo'] ?? '';
  return $out;
}

function rankings(array $r): array {
  $out = [];
  $rank = fn(string $where, array $p) => (int)q1("SELECT COUNT(*) + 1 AS n FROM {T}titles WHERE type = ? AND $where", array_merge([$r['type']], $p))['n'];
  $popv = (float)$r['popularity'];
  $pop = $rank('popularity > ?', [$popv]);
  if ($pop <= 500) $out[] = ['kind' => 'popular', 'scope' => 'all', 'rank' => $pop];
  if ($r['year']) {
    $py = $rank('year = ? AND popularity > ?', [(int)$r['year'], $popv]);
    if ($py <= 100) $out[] = ['kind' => 'popular', 'scope' => (int)$r['year'], 'rank' => $py];
  }
  if ($r['rating']) {
    $rr = $rank('rating > ? AND popularity >= 60', [(int)$r['rating']]);
    if ($rr <= 500) $out[] = ['kind' => 'rated', 'scope' => 'all', 'rank' => $rr];
    if ($r['year']) {
      $ry = $rank('year = ? AND rating > ? AND popularity >= 40', [(int)$r['year'], (int)$r['rating']]);
      if ($ry <= 100) $out[] = ['kind' => 'rated', 'scope' => (int)$r['year'], 'rank' => $ry];
    }
  }
  usort($out, fn($a, $b) => $a['rank'] <=> $b['rank']);
  return array_slice($out, 0, 4);
}

/** Episodes in each season, when they count 1, 2, 3. The same as perSeason() in web/js/store.js. */
function per_season(array $seasons): array {
  foreach ($seasons as $i => $s) if ($s['n'] !== $i + 1 || $s['episodes'] < 1) return [];
  return array_column($seasons, 'episodes');
}

/** A titles row in the app's media shape; $full adds everything a title page needs. */
function to_media(array $r, bool $full = false): array {
  $m = [
    'id' => $r['id'], 'type' => $r['type'], 'title' => $r['title'], 'originalTitle' => $r['original_title'] ?? '',
    'year' => num($r['year']), 'date' => $r['date'] ?? '', 'overview' => ($r['overview'] ?? '') !== '' ? $r['overview'] : ($r['description'] ?? ''),
    'poster' => $r['poster'] ?? '', 'backdrop' => $r['backdrop'] ?? '', 'genres' => jdec($r['genres']) ?? [],
    'subgenres' => jdec($r['subgenres'] ?? null) ?? [],
    'rating' => int_or_zero($r['rating']), 'votes' => 0, 'runtime' => int_or_zero($r['runtime']),
    'episodes' => int_or_zero($r['episodes']), 'seasons' => int_or_zero($r['seasons']), 'director' => $r['director'] ?? '',
    'tmdbId' => $r['tmdb_id'] ?? '', 'imdbId' => $r['imdb_id'] ?? '', 'popularity' => (float)$r['popularity'],
    'ratingSource' => $r['rating'] ? ($r['type'] === 'tv' ? 'TVmaze' : rating_source($r)) : '',
  ];
  if ($r['type'] === 'tv') { // for a library: whether more is coming, and which episode is S2 E4
    $m['status'] = $r['status'] ?? '';
    $m['perSeason'] = per_season(jdec($r['season_json'] ?? null) ?? []);
    $m['ahead'] = array_values(array_filter(jdec($r['extra'] ?? null)['ahead'] ?? [], fn($d) => $d >= today()));
  }
  if (!$full) return $m;
  $cast = jdec($r['cast_json']) ?? [];
  $crew = jdec($r['crew_json'] ?? null) ?? [];
  $ph = photos(array_merge(array_column($cast, 'personId'), array_column($crew, 'personId')));
  foreach ($cast as &$c) $c['photo'] = ($ph[$c['personId'] ?? ''] ?? '') ?: ($c['photo'] ?? ''); // their own first: it's more often under a free license than TVmaze's
  unset($c);
  foreach ($crew as &$c) $c['photo'] = $ph[$c['personId']] ?? '';
  unset($c);
  $sources = [];
  foreach (q('SELECT source, url FROM {T}sources WHERE title_id = ?', [$r['id']]) as $s) {
    $sources[] = array_merge(LICENSES[$s['source']] ?? ['name' => $s['source']], ['key' => $s['source'], 'sourceUrl' => $s['url']]);
  }
  $formats = ['Scripted' => 'TV', 'Animation' => 'TV · Animation'];
  return array_merge($m, [
    'description' => $r['description'] ?? '', 'cast' => $cast, 'crew' => $crew,
    'seasonList' => jdec($r['season_json']) ?? [], 'episodeList' => jdec($r['episode_json']) ?? [],
    'extra' => jdec($r['extra'], false) ?? new stdClass(),
    'format' => $r['type'] === 'tv' ? ($formats[$r['subtype'] ?? ''] ?? (($r['subtype'] ?? '') !== '' ? $r['subtype'] : 'TV')) : 'Movie',
    'rankings' => rankings($r), 'status' => $r['status'] ?? '', 'network' => $r['network'] ?? '', 'language' => $r['language'] ?? '',
    'awards' => int_or_zero($r['awards']),
    'ratingSource' => $r['rating'] ? ($r['type'] === 'tv' ? 'TVmaze' : rating_source($r)) : '',
    'posterCredit' => $r['poster_credit'] ?? '',
    'links' => [
      'imdb' => $r['imdb_id'] ? "https://www.imdb.com/title/{$r['imdb_id']}/" : '',
      'wikipedia' => $r['enwiki'] ? 'https://en.wikipedia.org/wiki/' . rawurlencode(str_replace(' ', '_', $r['enwiki'])) : '',
      'wikidata' => $r['wikidata_id'] ? "https://www.wikidata.org/wiki/{$r['wikidata_id']}" : '',
      'tvmaze' => $r['tvmaze_id'] ? "https://www.tvmaze.com/shows/{$r['tvmaze_id']}" : '',
    ],
    'sources' => $sources,
  ]);
}
function rating_source(array $r): string {
  $x = jdec($r['extra'] ?? null) ?? [];
  return isset($x['reviews']['metacritic']) ? 'Metacritic' : 'Critics';
}

/** "zombie,zombies" → its words, with nothing in them that means something in a pattern. One that's never there when nothing is left. */
function about_words(string $about): array {
  $words = array_map(fn($w) => trim(preg_replace("/[^\p{L}\p{N} '’-]+/u", '', $w) ?? ''), array_slice(explode(',', mb_substr($about, 0, 300)), 0, 12));
  return array_values(array_filter($words, fn($w) => mb_strlen($w) > 2)) ?: ['no such word'];
}

function paged(string $where, array $params, string $order, $page): array {
  $p = max(1, (int)$page);
  $total = (int)q1("SELECT COUNT(*) AS n FROM {T}titles WHERE $where", $params)['n'];
  // Hundreds of titles are equally popular: with the id they have one order, so no page repeats or skips any.
  $rows = q("SELECT * FROM {T}titles WHERE $where ORDER BY $order, id DESC LIMIT ? OFFSET ?", array_merge($params, [PAGE_SIZE, ($p - 1) * PAGE_SIZE]));
  return ['items' => array_map('to_media', $rows), 'page' => $p, 'totalPages' => max(1, (int)ceil($total / PAGE_SIZE)), 'total' => $total];
}

// ---------- more like this ----------
// The same rules as web/js/similar.js, which explains them: change both.
const KIND_WEIGHT = ['Drama' => 3, 'Comedy' => 6, 'Thriller' => 6, 'Romance' => 7, 'Action' => 7, 'Crime' => 8, 'History' => 8, 'Adventure' => 8, 'Music' => 9, 'Family' => 9, 'Fantasy' => 10, 'Mystery' => 10, 'Horror' => 12,
  'War' => 12, 'Science Fiction' => 13, 'Animation' => 14, 'Western' => 14, 'Reality' => 14, 'Talk Show' => 14, 'News' => 14, 'Game Show' => 16, 'Documentary' => 16];
const TONGUE = 16;
const GROWN = 14;
/** The language each of these titles is in, unless that's English: [id => language]. */
function tongues(array $ids): array {
  $in = fn(array $a) => implode(',', array_fill(0, count($a), '?'));
  return $ids ? array_column(q('SELECT title_id, genre FROM {T}title_genres WHERE title_id IN (' . $in($ids) . ') AND genre IN (' . $in(LANGUAGES) . ')', array_merge($ids, LANGUAGES)), 'genre', 'title_id') : [];
}
function similar_weight(string $kind): int { return KIND_WEIGHT[$kind] ?? 10; }
function similar_traits(array $r, string $tongue = ''): array {
  return [
    'tongue' => $tongue,
    'kinds' => array_values(array_unique(array_merge(jdec($r['genres']) ?? [], jdec($r['subgenres']) ?? []))),
    'directors' => array_values(array_filter(explode(', ', (string)$r['director']), fn($d) => strlen($d) > 2)),
    'leads' => array_column(array_slice(jdec($r['cast_json']) ?? [], 0, 5), 'name'),
    'year' => (int)$r['year'], 'popularity' => (float)$r['popularity'], 'rating' => (int)$r['rating'],
  ];
}
function likeness(array $a, array $b): float {
  $s = $b['popularity'] * 0.6;
  foreach ($b['kinds'] as $k) $s += in_array($k, $a['kinds'], true) ? similar_weight($k) : -0.4 * similar_weight($k);
  $cast = count(array_intersect($b['leads'], $a['leads']));
  if (in_array('Family', $a['kinds'], true) && !array_intersect(['Family', 'Animation'], $b['kinds']) && $cast < 2) $s -= GROWN;
  if (array_intersect($b['directors'], $a['directors'])) $s += 15;
  if ($a['tongue'] !== '' && $a['tongue'] === $b['tongue']) $s += TONGUE;
  $s += 2 * $cast;
  if ($a['rating']) $s -= $b['rating'] ? min(8, abs($a['rating'] - $b['rating']) * 0.2) : 5;
  return $a['year'] && $b['year'] ? $s - min(10, abs($a['year'] - $b['year']) / 3) : $s;
}

// ---------- people ----------
const ROLE_GROUP = [
  'Actor' => 'Acting', 'Voice' => 'Voice', 'Director' => 'Directing', 'Creator' => 'Creating', 'Screenplay' => 'Writing', 'Writer' => 'Writing',
  'Producer' => 'Production', 'Executive Producer' => 'Production', 'Co-Executive Producer' => 'Production',
  'Music' => 'Music', 'Composer' => 'Music', 'Cinematography' => 'Camera', 'Director of Photography' => 'Camera', 'Editing' => 'Editing',
];
function group_of(string $role): string { return ROLE_GROUP[$role] ?? 'Crew'; }

function person_card(array $r): array {
  return ['id' => $r['id'], 'name' => $r['name'], 'department' => $r['department'] ?? '', 'photo' => $r['photo'] ?? '',
    'credits' => (int)$r['credits'], 'born' => $r['born'] ?? '', 'died' => $r['died'] ?? ''];
}
