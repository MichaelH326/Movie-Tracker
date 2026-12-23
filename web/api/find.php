<?php
// Many titles looked up at once, for people bringing their history from Letterboxd or IMDb: one request and one read of
// the catalog per 200 titles instead of a search for each, which would take minutes and most of the host's daily limits.
// POST /api/match {titles: [{title, year, type, imdb}]} → {items: [title or null, in the same order]}
// server/find.mjs does the same for the Node server. Nothing sent here is kept.
declare(strict_types=1);

const FIND_MOST = 200;

/** The one title meant by a name and a year, from the most popular down. A year may be one off; without one, the most popular. */
function meant(array $rows, int $year, string $type): ?string {
  $near = null;
  foreach ($rows as $r) {
    if ($type !== '' && $r['type'] !== $type) continue;
    if (!$year || (int)$r['year'] === $year) return $r['id'];
    if ($r['year'] && abs((int)$r['year'] - $year) === 1) $near ??= $r['id'];
  }
  return $near;
}

function find_api(): void {
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') send(405, ['error' => 'method']);
  $in = json_decode((string)file_get_contents('php://input', false, null, 0, 200000), true);
  $asked = is_array($in) ? ($in['titles'] ?? null) : null;
  if (!is_array($asked) || !$asked || count($asked) > FIND_MOST) send(400, ['error' => 'bad']);
  $text = fn($v, int $max) => is_string($v) && mb_check_encoding($v, 'UTF-8') ? mb_substr($v, 0, $max) : '';
  $want = array_map(fn($t) => is_array($t) ? [
    'name' => lead(norm_text($text($t['title'] ?? '', 300))), 'year' => is_numeric($t['year'] ?? null) ? (int)$t['year'] : 0,
    'type' => in_array($t['type'] ?? '', ['movie', 'tv'], true) ? $t['type'] : '',
    'imdb' => preg_match('/^tt\d{1,12}$/D', $text($t['imdb'] ?? '', 20)) ? $t['imdb'] : '',
  ] : ['name' => '', 'year' => 0, 'type' => '', 'imdb' => ''], array_values($asked));

  $byImdb = [];
  if ($ids = array_values(array_unique(array_filter(array_column($want, 'imdb'))))) {
    foreach (q('SELECT id, imdb_id FROM {T}titles WHERE imdb_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') ORDER BY popularity DESC', $ids) as $r) $byImdb[$r['imdb_id']] ??= $r['id'];
  }
  $names = [];
  foreach ($want as $w) if ($w['name'] !== '' && !isset($byImdb[$w['imdb']])) $names[$w['name']] = [];
  if ($names) {
    foreach (rows('SELECT id, type, title, original_title, year FROM {T}' . finder() . ' ORDER BY popularity DESC') as $r) {
      foreach (array_unique([lead(norm_text($r['title'])), lead(norm_text($r['original_title'] ?? ''))]) as $n) if (isset($names[$n])) $names[$n][] = $r;
    }
  }
  $found = array_map(fn($w) => $byImdb[$w['imdb']] ?? ($w['name'] === '' ? null : meant($names[$w['name']], $w['year'], $w['type'])), $want);
  $rows = array_column(in_order('titles', array_values(array_unique(array_filter($found)))), null, 'id');
  send(200, ['items' => array_map(fn($id) => $id && isset($rows[$id]) ? to_media($rows[$id]) : null, $found)]);
}
