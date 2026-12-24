<?php
// Kinora catalog API for PHP + MySQL hosting. Same routes and JSON as server/index.mjs:
//   /api/meta  /api/genres?type=  /api/section/:type/:key  /api/discover/:type  /api/top/:type
//   /api/search?q=&types=&typos=&page=  /api/title/:id  /api/find/imdb/:tt  /api/people  /api/person/:id  /api/covers?ids=
//   /api/sync (POST; sync.php)  /api/poll (POST; poll.php)  /api/match (POST; find.php)  /api/watched (POST; watched.php)  /api/calendar/:code  /api/open/… (pages for search engines and shared links; open.php)
// .htaccess rewrites /api/<route> to index.php?route=<route>.
declare(strict_types=1);
require __DIR__ . '/lib.php';
require __DIR__ . '/search.php';

$route = trim((string)($_GET['route'] ?? ''), '/');
$g = fn(string $k, string $def = '') => is_string($_GET[$k] ?? null) ? $_GET[$k] : $def;

try {
  // ---- synced libraries: written by the app, as polls are ----
  if ($route === 'sync') { require __DIR__ . '/sync.php'; sync_api(); }

  // ---- party polls, and the pages with an address of their own ----
  if ($route === 'poll') { require __DIR__ . '/poll.php'; poll_api(); }
  if (preg_match('#^calendar/([0-9A-HJKMNP-TV-Z]{8})$#D', $route, $m)) { require __DIR__ . '/poll.php'; poll_calendar($m[1]); }
  if ($route === 'watched') { require __DIR__ . '/watched.php'; watched_api(); } // the browser extension's
  if (str_starts_with($route, 'open/')) { require __DIR__ . '/open.php'; open_link(substr($route, 5)); }

  // ---- many titles at once, for imports ----
  if ($route === 'match') { require __DIR__ . '/find.php'; find_api(); }

  // ---- everything below is the public catalog: from the cache when it's there (cache.php) ----
  $asked = [];
  foreach (['about', 'by', 'decade', 'department', 'genre', 'ids', 'language', 'page', 'q', 'sort', 'status', 'type', 'types', 'typos', 'year'] as $k) if ($g($k) !== '') $asked[$k] = $g($k);
  // Browsers keep answers for an hour. Not meta: the app asks for it to renew the host's browser check (js/host.js).
  Cache::start("$route?" . http_build_query($asked), 6 * 3600, $route === 'meta' ? 'no-cache' : 'public, max-age=3600');

  // ---- meta ----
  if ($route === 'meta') {
    $counts = [];
    foreach (q('SELECT type, COUNT(*) AS n FROM {T}titles GROUP BY type') as $r) $counts[$r['type']] = (int)$r['n'];
    send(200, [
      'builtAt' => q1("SELECT v FROM {T}meta WHERE k = 'built_at'")['v'] ?? null,
      'counts' => $counts, 'sources' => array_values(LICENSES), 'covers' => false,
      'people' => (bool)q1('SELECT 1 AS x FROM {T}people LIMIT 1'),
    ]);
  }

  // ---- genres ----
  if ($route === 'genres') {
    $type = $g('type') === 'tv' ? 'tv' : 'movie';
    $rows = q('SELECT g.genre, COUNT(*) AS n FROM {T}title_genres g JOIN {T}titles t ON t.id = g.title_id WHERE t.type = ? GROUP BY g.genre ORDER BY g.genre', [$type]);
    // Posters of each genre's three most popular titles, for genre tiles (window functions: MySQL 8 / MariaDB 10.2+).
    $posters = [];
    try {
      foreach (q('SELECT genre, poster FROM (SELECT g.genre, t.poster, ROW_NUMBER() OVER (PARTITION BY g.genre ORDER BY t.popularity DESC) AS rn
          FROM {T}title_genres g JOIN {T}titles t ON t.id = g.title_id WHERE t.type = ? AND t.poster IS NOT NULL) x WHERE rn <= 3', [$type]) as $p) $posters[$p['genre']][] = $p['poster'];
    } catch (Throwable $e) { /* older MySQL: tiles fall back to plain colour */ }
    send(200, array_map(fn($r) => ['id' => $r['genre'], 'name' => $r['genre'], 'count' => (int)$r['n'],
      'kind' => in_array($r['genre'], SUBGENRES, true) ? 'subgenre' : (in_array($r['genre'], LANGUAGES, true) ? 'language' : 'genre'), 'posters' => $posters[$r['genre']] ?? []], $rows));
  }

  // ---- curated sections ----
  // Shows are rated by TVmaze's visitors, and it doesn't say how many: a few fans can put a new series above The Wire. How
  // widely known a show is counts along, and the lists of the best wait until it has been out for a year.
  $settled = 'rating + popularity * 0.5 DESC, popularity DESC';
  if (preg_match('#^section/(movie|tv)/(\w+)$#', $route, $m)) {
    [, $type, $key] = $m;
    $S = [
      'movie' => [
        'popular' => ["type = 'movie' AND date <= ?", [today()], 'popularity DESC'],
        'recent' => ["type = 'movie' AND date <= ? AND date >= ? AND popularity >= 50", [today(), shift_years(-2)], 'date DESC'],
        'upcoming' => ["type = 'movie' AND date > ?", [today()], 'popularity DESC, date ASC'],
        'acclaimed' => ["type = 'movie' AND awards > 0 AND popularity >= 40", [], 'LEAST(awards, 20) * popularity DESC'],
        'classics' => ["type = 'movie' AND year < 1980", [], 'popularity DESC'],
      ],
      'tv' => [
        'popular' => ["type = 'tv' AND date <= ? AND " . SERIES, [today()], 'popularity DESC, rating IS NULL, rating DESC'],
        'airing' => ["type = 'tv' AND status = 'Running' AND " . SERIES, [], 'popularity DESC, rating IS NULL, rating DESC'],
        'top_rated' => ["type = 'tv' AND rating IS NOT NULL AND popularity >= 75 AND " . SERIES . " AND IFNULL(subtype, '') != 'Reality' AND date <= ?", [shift_years(-1)], $settled],
        'recent' => ["type = 'tv' AND date >= ? AND date <= ? AND " . SERIES, [shift_years(-2), today()], 'popularity DESC'],
        'classics' => ["type = 'tv' AND year < 2000 AND " . SERIES, [], 'popularity DESC'],
      ],
    ];
    if (!isset($S[$type][$key])) send(404, ['error' => 'Not found']);
    [$where, $params, $order] = $S[$type][$key];
    send(200, paged($where, $params, $order, $g('page', '1')));
  }

  // ---- discover (browse filters) ----
  if (preg_match('#^discover/(movie|tv)$#', $route, $m)) {
    $where = ['type = ?']; $params = [$m[1]];
    foreach (['genre', 'language'] as $k) if ($g($k) !== '') { $where[] = 'id IN (SELECT title_id FROM {T}title_genres WHERE genre = ?)'; $params[] = $g($k); }
    $year = (int)$g('year', '0'); $decade = (int)$g('decade', '0');
    if ($year) { $where[] = 'year = ?'; $params[] = $year; }
    elseif ($decade) { $where[] = 'year >= ? AND year < ?'; array_push($params, $decade, $decade + 10); }
    if ($g('status') === 'upcoming') { $where[] = 'date > ?'; $params[] = today(); }
    if ($g('status') === 'released') { $where[] = 'date <= ?'; $params[] = today(); }
    if ($g('status') === 'airing') $where[] = "status = 'Running'";
    $sorts = [
      'popularity' => 'popularity DESC', 'newest' => 'date IS NULL, date DESC', 'oldest' => 'date IS NULL, date ASC',
      'title' => 'title ASC', 'rating' => 'rating IS NULL, popularity < 60, ' . ($m[1] === 'tv' ? $settled : 'rating DESC, popularity DESC'),
    ];
    if ($g('about') !== '') { // Words of which one is in the description, whole. Written so that every version of MySQL and MariaDB knows it, and read once, as it takes a while.
      $words = implode('|', about_words($g('about')));
      array_push($where, 'overview REGEXP ?', 'overview REGEXP ?'); // looking for the letters first takes a quarter of the time
      array_push($params, $words, "(^|[^[:alnum:]])($words)([^[:alnum:]]|$)");
      $params = array_column(q('SELECT id FROM {T}titles WHERE ' . implode(' AND ', $where) . ' ORDER BY popularity DESC LIMIT 600', $params), 'id');
      $where = [$params ? 'id IN (' . implode(',', array_fill(0, count($params), '?')) . ')' : '1 = 0'];
    }
    send(200, paged(implode(' AND ', $where), $params, $sorts[$g('sort')] ?? $sorts['popularity'], $g('page', '1')));
  }

  // ---- top lists ----
  if (preg_match('#^top/(movie|tv)$#', $route, $m)) {
    $type = $m[1];
    $hasRatings = (bool)q1('SELECT 1 AS x FROM {T}titles WHERE type = ? AND rating IS NOT NULL LIMIT 1', [$type]);
    $by = $g('by') === 'rated' && $hasRatings ? 'rated' : 'popular';
    $series = $type === 'tv' ? ' AND ' . SERIES : '';
    $res = $by === 'rated'
      ? paged("type = ? AND rating IS NOT NULL AND popularity >= 60$series" . ($type === 'tv' ? ' AND date <= ?' : ''), $type === 'tv' ? [$type, shift_years(-1)] : [$type], $type === 'tv' ? $settled : 'rating DESC, popularity DESC', $g('page', '1'))
      : paged("type = ? AND date <= ?$series", [$type, today()], 'popularity DESC, awards DESC', $g('page', '1'));
    send(200, array_merge($res, ['by' => $by, 'hasRatings' => $hasRatings]));
  }

  // ---- search: forgives spacing, punctuation, a year and typos (search.php) ----
  if ($route === 'search') {
    $types = array_values(array_intersect(explode(',', $g('types', 'movie')), ['movie', 'tv'])) ?: ['movie'];
    $res = search_catalog($g('q'), $types, $g('typos', '1') !== '0', max(1, (int)$g('page', '1')));
    send(200, ['items' => array_map('to_media', $res['items']), 'people' => array_map('person_card', $res['people']), 'close' => $res['close'], 'totalPages' => $res['totalPages']]);
  }

  // ---- title page ----
  if (preg_match('#^title/((?:movie|tv):[\w-]+)$#', $route, $m)) {
    $r = q1('SELECT * FROM {T}titles WHERE id = ?', [$m[1]]);
    if (!$r) send(404, ['error' => 'Not found']);
    send(200, array_merge(to_media($r, true), ['recommendations' => recommendations($r)]));
  }

  // Several titles by id, in the order asked (the app's trending row).
  if ($route === 'titles') {
    $ids = array_slice(array_values(array_filter(explode(',', $g('ids')), fn($id) => preg_match('#^(movie|tv):[\w-]+$#', $id))), 0, 60);
    $byId = [];
    if ($ids) foreach (q('SELECT * FROM {T}titles WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')', $ids) as $r) $byId[$r['id']] = $r;
    send(200, ['items' => array_values(array_map(fn($id) => to_media($byId[$id]), array_filter($ids, fn($id) => isset($byId[$id]))))]);
  }

  if (preg_match('#^find/imdb/(tt\d+)$#', $route, $m)) {
    $r = q1('SELECT * FROM {T}titles WHERE imdb_id = ? ORDER BY popularity DESC LIMIT 1', [$m[1]]);
    if (!$r) send(404, ['error' => 'Not found']);
    send(200, to_media($r));
  }

  // ---- people ----
  if ($route === 'people') {
    $dept = $g('department'); $p = max(1, (int)$g('page', '1'));
    $where = $dept !== '' ? 'WHERE department = ?' : ''; $params = $dept !== '' ? [$dept] : [];
    $total = (int)q1("SELECT COUNT(*) AS n FROM {T}people $where", $params)['n'];
    $rows = q("SELECT * FROM {T}people $where ORDER BY score DESC LIMIT ? OFFSET ?", array_merge($params, [PAGE_SIZE, ($p - 1) * PAGE_SIZE]));
    send(200, ['items' => array_map('person_card', $rows), 'page' => $p, 'totalPages' => max(1, (int)ceil($total / PAGE_SIZE)), 'total' => $total]);
  }

  if (preg_match('#^person/(person:[a-z0-9-]+)$#', $route, $m)) {
    $res = person_detail($m[1]);
    if (!$res) send(404, ['error' => 'Not found']);
    send(200, $res);
  }

  // ---- covers: stored links only (no third-party lookups on shared hosting) ----
  if ($route === 'covers') {
    $ids = array_slice(array_values(array_filter(explode(',', $g('ids')), fn($id) => preg_match('#^(movie|tv):[\w-]+$#', $id))), 0, 60);
    $covers = new stdClass();
    if ($ids) {
      foreach (q('SELECT id, poster, backdrop FROM {T}titles WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')', $ids) as $r) {
        $covers->{$r['id']} = ($r['poster'] || $r['backdrop']) ? ['poster' => $r['poster'] ?? '', 'backdrop' => $r['backdrop'] ?? ''] : null;
      }
    }
    send(200, ['covers' => $covers, 'enabled' => false]);
  }

  send(404, ['error' => 'Not found']);
} catch (Throwable $e) {
  // Configuration and database errors: an older answer if there is one. Otherwise the app falls back to its bundled catalog.
  Cache::rescue();
  if (str_starts_with($route, 'open/')) open_unavailable(substr($route, 5));
  send(503, ['error' => 'Catalog unavailable']);
}

function recommendations(array $r): array {
  $own = similar_traits($r, tongues([$r['id']])[$r['id']] ?? '');
  $kinds = array_merge($own['kinds'], array_filter([$own['tongue']]));
  $case = implode(' ', array_map(fn($k) => 'WHEN ? THEN ' . ($k === $own['tongue'] ? TONGUE : similar_weight($k)), $kinds));
  // The 200 are picked by id first: sorting whole rows takes five times as long.
  $found = $kinds ? q("SELECT t.* FROM (SELECT p.id FROM (SELECT title_id, SUM(CASE genre $case END) AS shared FROM {T}title_genres
      WHERE genre IN (" . implode(',', array_fill(0, count($kinds), '?')) . ') GROUP BY title_id) g JOIN {T}titles p ON p.id = g.title_id
      WHERE p.type = ? AND p.id != ? ORDER BY g.shared + p.popularity * 0.6 DESC LIMIT 200) best JOIN {T}titles t ON t.id = best.id', array_merge($kinds, $kinds, [$r['type'], $r['id']])) : [];
  foreach ($own['directors'] as $d) $found = array_merge($found, q('SELECT * FROM {T}titles WHERE type = ? AND id != ? AND director LIKE ? ORDER BY popularity DESC LIMIT 15',
    [$r['type'], $r['id'], '%' . addcslashes($d, '%_\\') . '%']));
  $scored = []; $found = array_column($found, null, 'id'); $spoken = $own['tongue'] === '' ? [] : tongues(array_keys($found));
  foreach ($found as $id => $x) $scored[] = [likeness($own, similar_traits($x, $spoken[$id] ?? '')), $x];
  usort($scored, fn($a, $b) => $b[0] <=> $a[0]);
  return array_map(fn($p) => to_media($p[1]), array_slice($scored, 0, 12));
}

function person_detail(string $id): ?array {
  $p = q1('SELECT * FROM {T}people WHERE id = ?', [$id]);
  if (!$p) { // someone whose name is spelled another way now, so old links and people followed keep working
    $moved = json_decode((string)@file_get_contents(__DIR__ . '/moved-people.json'), true) ?: [];
    $to = $moved[substr($id, 7)] ?? null;
    return $to ? person_detail("person:$to") : null;
  }
  $rows = q('SELECT c.role, c.chr, c.ord, t.* FROM {T}credits c JOIN {T}titles t ON t.id = c.title_id WHERE c.person_id = ? ORDER BY t.date DESC', [$id]);
  $credits = array_map(fn($r) => ['role' => $r['role'], 'group' => group_of($r['role']), 'character' => $r['chr'] ?? '', 'billing' => (int)$r['ord'], 'media' => to_media($r)], $rows);

  $weight = fn($c) => $c['media']['popularity'] * (preg_match('/Acting|Voice/', $c['group']) ? 1 / (1 + $c['billing'] * 0.25) : 1);
  $sorted = $credits;
  usort($sorted, fn($a, $b) => $weight($b) <=> $weight($a));
  $knownFor = []; $seen = [];
  foreach ($sorted as $c) { if (isset($seen[$c['media']['id']])) continue; $seen[$c['media']['id']] = 1; $knownFor[] = $c['media']; if (count($knownFor) >= 8) break; }

  $collab = q('SELECT p.*, COUNT(DISTINCT c2.title_id) AS shared FROM {T}credits c1
      JOIN {T}credits c2 ON c2.title_id = c1.title_id AND c2.person_id != c1.person_id
      JOIN {T}people p ON p.id = c2.person_id
      WHERE c1.person_id = ? GROUP BY p.id HAVING shared >= 2 ORDER BY shared DESC, p.score DESC LIMIT 12', [$id]);

  $genres = []; $years = []; $ids = []; $movies = []; $shows = [];
  foreach ($credits as $c) {
    foreach ($c['media']['genres'] as $gname) $genres[$gname] = ($genres[$gname] ?? 0) + 1;
    if ($c['media']['year']) $years[] = $c['media']['year'];
    $ids[$c['media']['id']] = 1;
    if ($c['media']['type'] === 'movie') $movies[$c['media']['id']] = 1; else $shows[$c['media']['id']] = 1;
  }
  arsort($genres);
  return array_merge(person_card($p), [
    'score' => (float)$p['score'], 'qid' => $p['qid'] ?? '', 'description' => $p['description'] ?? '', 'bio' => $p['bio'] ?? '',
    'birthplace' => $p['birthplace'] ?? '', 'occupations' => jdec($p['occupations']) ?? [], 'photoCredit' => $p['photo_credit'] ?? '',
    'links' => [
      'wikipedia' => $p['enwiki'] ? 'https://en.wikipedia.org/wiki/' . rawurlencode(str_replace(' ', '_', $p['enwiki'])) : '',
      'wikidata' => $p['qid'] ? "https://www.wikidata.org/wiki/{$p['qid']}" : '',
    ],
    'stats' => [
      'titles' => count($ids), 'movies' => count($movies), 'shows' => count($shows),
      'firstYear' => $years ? min($years) : null, 'lastYear' => $years ? max($years) : null,
      'genres' => array_map(fn($n, $c) => ['name' => $n, 'count' => $c], array_keys(array_slice($genres, 0, 6, true)), array_slice($genres, 0, 6, true)),
    ],
    'knownFor' => $knownFor, 'credits' => $credits,
    'collaborators' => array_map(fn($r) => array_merge(person_card($r), ['shared' => (int)$r['shared']]), $collab),
  ]);
}
