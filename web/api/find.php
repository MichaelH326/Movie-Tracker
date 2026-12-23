<?php
// Many titles looked up at once, for people bringing their history from Letterboxd or IMDb: one request and one read of
// the catalog per 200 titles instead of a search for each, which would take minutes and most of the host's daily limits.
// POST /api/match {titles: [{title, year, type, imdb}]} → {items: [title or null, in the same order]}
// server/find.mjs does the same for the Node server. Nothing sent here is kept.
declare(strict_types=1);

const FIND_MOST = 200;

// Lists name films their own way: "Se7en", "The Empire Strikes Back", "Glass Onion", "A Silent Voice: The Movie".
const OWN = 0; const OTHER = 1; const PART = 2;
/** A name as it's compared: no leading "the", "Vol. 1" is "Volume 1", and spaces don't count: "Alien³" is Alien 3. */
function listed(string $s): string { return str_replace(' ', '', preg_replace(['/ vol (?=\d)/', '/ junior$/'], [' volume ', ' jr'], lead(norm_text($s))) ?? ''); }
/** "Star Wars: Episode V – The Empire Strikes Back" is also its end, its start, and both without the middle. */
function parts_of(string $title): array {
  $p = preg_split('/: | [–—-] /u', $title) ?: [$title];
  if (count($p) < 2) return [];
  $end = end($p);
  return array_filter([$end, $p[0], count($p) > 2 ? "$p[0] $end" : ''], fn($s) => mb_strlen($s) > 3);
}

/**
 * The one title meant by a name and a year, from the most popular down. A title's own name counts most, and its year may be
 * one off. Its other names come next, and a part of its name only with the right year. Without a year, the most popular.
 */
function meant(array $rows, int $year, string $type): ?string {
  $best = null; $least = 9;
  foreach ($rows as [$r, $kind]) {
    if ($type !== '' && $r['type'] !== $type) continue;
    $off = !$year ? 0 : ($r['year'] ? abs((int)$r['year'] - $year) : 9);
    if ($off > 1 || ($kind === PART && ($off || !$year))) continue;
    $order = [OWN => 0, OTHER => 2, PART => 3][$kind] + ($off ? ($kind === OWN ? 1 : 2) : 0);
    if ($order < $least) { $least = $order; $best = $r['id']; }
  }
  return $best;
}

function find_api(): void {
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') send(405, ['error' => 'method']);
  $in = json_decode((string)file_get_contents('php://input', false, null, 0, 200000), true);
  $asked = is_array($in) ? ($in['titles'] ?? null) : null;
  if (!is_array($asked) || !$asked || count($asked) > FIND_MOST) send(400, ['error' => 'bad']);
  $text = fn($v, int $max) => is_string($v) && mb_check_encoding($v, 'UTF-8') ? mb_substr($v, 0, $max) : '';
  $want = array_map(fn($t) => is_array($t) ? [
    'name' => listed($text($t['title'] ?? '', 300)), 'start' => listed(explode(': ', $text($t['title'] ?? '', 300))[0]), 'year' => is_numeric($t['year'] ?? null) ? (int)$t['year'] : 0,
    'type' => in_array($t['type'] ?? '', ['movie', 'tv'], true) ? $t['type'] : '',
    'imdb' => preg_match('/^tt\d{1,12}$/D', $text($t['imdb'] ?? '', 20)) ? $t['imdb'] : '',
  ] : ['name' => '', 'start' => '', 'year' => 0, 'type' => '', 'imdb' => ''], array_values($asked));

  $byImdb = [];
  if ($ids = array_values(array_unique(array_filter(array_column($want, 'imdb'))))) {
    foreach (q('SELECT id, imdb_id FROM {T}titles WHERE imdb_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') ORDER BY popularity DESC', $ids) as $r) $byImdb[$r['imdb_id']] ??= $r['id'];
  }
  $names = [];
  foreach ($want as $w) if ($w['name'] !== '' && !isset($byImdb[$w['imdb']])) $names[$w['name']] = $names[$w['start']] = [];
  if ($names) {
    foreach (rows('SELECT id, type, title, original_title, year, search_text FROM {T}' . finder() . ' ORDER BY popularity DESC') as $r) {
      $called = [];
      foreach (parts_of($r['title']) as $n) $called[listed($n)] = PART;
      foreach (array_slice(explode('| ', $r['search_text']), 1) as $n) $called[listed($n)] = OTHER;
      foreach ([$r['title'], $r['original_title'] ?? ''] as $n) $called[listed($n)] = OWN;
      unset($r['search_text']);
      foreach ($called as $n => $kind) if (isset($names[$n])) $names[$n][] = [$r, $kind];
    }
  }
  // "A Silent Voice: The Movie" is only A Silent Voice here.
  $find = fn($w) => meant($names[$w['name']], $w['year'], $w['type'])
    ?? ($w['year'] && $w['start'] !== $w['name'] ? meant(array_filter($names[$w['start']], fn($x) => $x[1] === OWN && (int)$x[0]['year'] === $w['year']), $w['year'], $w['type']) : null);
  $found = array_map(fn($w) => $byImdb[$w['imdb']] ?? ($w['name'] === '' ? null : $find($w)), $want);
  $rows = array_column(in_order('titles', array_values(array_unique(array_filter($found)))), null, 'id');
  send(200, ['items' => array_map(fn($id) => $id && isset($rows[$id]) ? to_media($rows[$id]) : null, $found)]);
}
