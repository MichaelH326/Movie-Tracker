<?php
// Search for the PHP catalog API: web/js/match.js in PHP, so the bundled catalog and this API give the same results.
// Change both together (tests/search.test.mjs runs the same queries against each). The rules are explained there.
declare(strict_types=1);
require_once __DIR__ . '/near.php';

const SEARCH_POP = 0.35;
const SEARCH_EXACT = 88;
const SEARCH_OTHER = 10;
const SEARCH_NEAR = 8;
const SEARCH_STRONG = 60;
const SEARCH_SIZE = 40; // titles at a time
const SEARCH_MOST = 400; // and altogether: PAGES in match.js

function squash(string $s): string { return str_replace(' ', '', $s); }
function lead(string $s): string { return preg_replace('/^(the|a|an) (?=.)/u', '', $s) ?? $s; }

/** ['full' => reading, 'dated' => reading + year, or null] */
function parse_query(string $q): array {
  $words = terms(mb_substr($q, 0, 200));
  $dated = null;
  if (count($words) > 1) {
    for ($i = count($words) - 1; $i >= 0; $i--) {
      if (!preg_match('/^(18[89]\d|19\d\d|20[0-4]\d)$/', $words[$i])) continue;
      $rest = $words; array_splice($rest, $i, 1);
      $dated = reading($rest) + ['year' => (int)$words[$i]];
      break;
    }
  }
  return ['full' => reading($words), 'dated' => $dated];
}
function reading(array $words): array {
  $text = lead(implode(' ', $words));
  return ['words' => $words, 'text' => $text, 'run' => squash($text)];
}

// ---------- as typed ----------

function name_tier(array $r, string $name): int {
  $n = lead($name);
  if (squash($n) === $r['run']) {
    $typed = implode(' ', $r['words']); // "the room" is The Room before Room
    return $name === $typed || ($n === $name && $r['text'] === $typed) ? SEARCH_EXACT : SEARCH_EXACT - 4;
  }
  $words = explode(' ', $n); $len = strlen($r['run']); $best = 0;
  foreach ($words as $i => $_) {
    $rest = array_slice($words, $i);
    if (!str_starts_with(implode('', $rest), $r['run'])) continue;
    $end = 0;
    foreach ($rest as $w) { if ($end >= $len) break; $end += strlen($w); }
    $whole = $end === $len;
    if (!$whole && mb_strlen($r['run']) < 4 && !str_starts_with(implode(' ', $rest), $r['text'])) continue;
    $best = max($best, $i === 0 ? ($whole ? 80 : 70) : ($whole ? 62 : 56));
  }
  if ($best) return $best;
  foreach ($r['words'] as $w) if (!str_contains(" $name", " $w")) return 0;
  return 55;
}
function strict_tier(array $r, array $doc): int {
  $t = 0;
  foreach ($doc['names'] as $n) $t = max($t, name_tier($r, $n));
  foreach ($doc['others'] ?? [] as $n) $t = max($t, name_tier($r, $n) - SEARCH_OTHER);
  if ($t) return $t;
  $words = $r['words']; $last = array_pop($words);
  foreach ($words as $w) if (!str_contains($doc['text'], " $w ")) return 0;
  if ($words && str_contains($doc['text'], ' ' . implode(' ', $r['words']) . ' ')) return 56; // someone's full name: Bruce Lee, and not a Bruce and a Lee
  return str_contains($doc['text'], " $last ") ? 45 : (str_contains($doc['text'], " $last") ? 25 : 0);
}
function person_tier(array $r, string $name): int {
  $t = name_tier($r, $name);
  return $t >= SEARCH_EXACT - 4 ? SEARCH_EXACT : ($t === 80 || $t === 62 ? 80 : ($t ? 60 : 0));
}
function best_tier(array $query, array $doc, callable $tier): int {
  $t = $tier($query['full'], $doc);
  if ($query['dated']) {
    $off = abs($doc['year'] - $query['dated']['year']);
    if ($off <= 1 && ($d = $tier($query['dated'], $doc))) $t = max($t, $d + ($off === 0 ? 10 : -10));
  }
  return $t;
}

// ---------- typos ----------

function slack(int $len): int { return $len < 4 ? 0 : ($len < 8 ? 1 : ($len < 16 ? 2 : 3)); }

function edits(string $a, string $b, bool $prefix = false): int {
  $a = mb_str_split($a); $b = mb_str_split($b); $n = count($a);
  if ($prefix) $b = array_slice($b, 0, $n + 3);
  $m = count($b); $before = []; $prev = range(0, $m);
  for ($i = 1; $i <= $n; $i++) {
    $row = [$i];
    for ($j = 1; $j <= $m; $j++) {
      $row[$j] = min($prev[$j] + 1, $row[$j - 1] + 1, $prev[$j - 1] + ($a[$i - 1] === $b[$j - 1] ? 0 : 1));
      if ($i > 1 && $j > 1 && $a[$i - 1] === $b[$j - 2] && $a[$i - 2] === $b[$j - 1]) $row[$j] = min($row[$j], $before[$j - 2] + 1);
    }
    $before = $prev; $prev = $row;
  }
  return $prefix ? min($prev) : $prev[$m];
}

function word_edits(string $w, string $target): ?int {
  if (str_starts_with($target, $w)) return 0;
  $a = mb_strlen($w); $b = mb_strlen($target);
  if ($a === 3 && $b === 3) {
    $x = mb_str_split($w); $y = mb_str_split($target); sort($x); sort($y);
    return $x === $y && edits($w, $target) === 1 ? 1 : null;
  }
  $k = slack($a);
  if ($a < 4 || abs($a - $b) > $k || ($a === 4 && mb_substr($w, 0, 1) !== mb_substr($target, 0, 1))) return null;
  // The built-in counts bytes and a swap as two, so it only rules words out; edits() decides.
  if (strlen($w) === $a && strlen($target) === $b && levenshtein($w, $target) > 2 * $k) return null;
  if (strlen($target) === $b && strlen($w) !== $a && foreign($w, $k)) return null;
  $d = edits($w, $target);
  return $d <= $k ? $d : null;
}
/** Whether $w has more letters than $k that plain ASCII text can't: "миядзаки" needn't be compared with English names. */
function foreign(string $w, int $k): bool {
  static $odd = [];
  return ($odd[$w] ??= mb_strlen($w) - strlen(preg_replace('/[^\x00-\x7f]/', '', $w))) > $k;
}
/** Total edits for every typed word to find a word in $text, or null. Remembers each word it has compared: most are far off, so only new and near ones are looked at. */
function words_edits(array $words, string $text): ?int {
  static $seen = [], $near = [];
  $have = array_flip(explode(' ', trim($text))); $sum = 0;
  foreach ($words as $w) {
    $seen[$w] ??= []; $near[$w] ??= [];
    foreach (array_diff_key($have, $seen[$w]) as $t => $_) {
      $e = word_edits($w, (string)$t);
      $seen[$w][$t] = true;
      if ($e !== null) $near[$w][$t] = $e;
    }
    $least = null;
    foreach (array_intersect_key($have, $near[$w]) as $t => $_) $least = min($least ?? 99, $near[$w][$t]);
    if ($least === null) return null;
    $sum += $least;
  }
  return $sum;
}
/** Only the first few other names in the same kind of letters: likeTyped in match.js. */
function like_typed(array $r, array $doc): array {
  if (empty($doc['others'])) return $doc;
  $mine = !preg_match('/[^\x00-\x7f]/', $r['run']); $others = [];
  foreach ($doc['others'] as $n) if (!preg_match('/[^\x00-\x7f]/', $n) === $mine) { $others[] = $n; if (count($others) === SEARCH_NEAR) break; }
  $doc['text'] = explode('| ', $doc['text'], 2)[0] . implode('', array_map(fn($n) => "| $n ", $others));
  $doc['others'] = $others;
  return $doc;
}
function close_tier(array $r, array $doc): int {
  $doc = like_typed($r, $doc);
  $t = 0; $len = mb_strlen($r['run']); $k = slack($len); $bytes = strlen($r['run']);
  $said = isset($doc['text']) ? words_edits($r['words'], $doc['text']) : 0; // the names are in there too, so most titles need no more than this
  foreach (array_merge($doc['names'], $doc['others'] ?? []) as $i => $name) {
    $less = $i < count($doc['names']) ? 0 : SEARCH_OTHER;
    $run = squash(lead($name)); $size = mb_strlen($run);
    if ($k && (isset($doc['text']) || abs($size - $len) <= $k) && $size >= $len - $k) {
      // As above: a cheap check first. Cutting the name at the typed length costs at most $k more edits.
      $maybe = $bytes !== $len ? strlen($run) !== $size || !foreign($r['run'], $k) : strlen($run) !== $size;
      if (!$maybe && levenshtein($r['run'], substr($run, 0, $len)) <= 3 * $k) for ($cut = $len - $k; $cut <= $len + $k && !$maybe; $cut++) $maybe = levenshtein($r['run'], substr($run, 0, $cut)) <= 2 * $k;
      if ($maybe) {
        $whole = abs($size - $len) <= $k ? edits($r['run'], $run) : 99;
        $e = min($whole, edits($r['run'], $run, true));
        if ($e <= $k) $t = max($t, ($whole === $e ? 64 : 60) - 6 * $e - $less);
      }
    }
    $e = $said === null ? null : words_edits($r['words'], $name);
    if ($e !== null) $t = max($t, 50 - 6 * $e - $less);
  }
  if ($t || !isset($doc['text'])) return $t;
  return $said === null ? 0 : max(1, 35 - 6 * $said);
}

// ---------- the search ----------

function title_doc(array $r): array {
  $names = array_values(array_unique(array_filter([norm_text($r['title']), norm_text($r['original_title'] ?? '')], fn($n) => $n !== '')));
  return ['id' => $r['id'], 'names' => $names, 'others' => array_map('trim', array_slice(explode('| ', $r['search_text']), 1)), 'text' => $r['search_text'], 'year' => (int)$r['year'], 'bonus' => (float)$r['popularity'] * SEARCH_POP];
}
function person_doc(array $r): array {
  return ['id' => $r['id'], 'names' => [trim($r['search_name'])], 'bonus' => min(19, log(1 + max(0, (float)$r['score']), 2) * 2)];
}
/** The best $limit of $docs as [id => [tier, score]]. $docs can be a generator, so a whole table never sits in memory. */
function ranked(iterable $docs, callable $tier, int $limit): array {
  $out = [];
  foreach ($docs as $d) if (($t = $tier($d)) > 0) $out[$d['id']] = [$t, $t + $d['bonus']];
  uasort($out, fn($a, $b) => $b[1] <=> $a[1]);
  return array_slice($out, 0, $limit, true);
}

const TITLE_COLS = 'id, title, original_title, year, popularity, search_text';
/** Where search looks titles up. Between a new version of the app and its first catalog there's no finder yet. */
function finder(): string {
  static $table = null;
  if ($table === null) try { q1('SELECT id FROM {T}finder LIMIT 1'); $table = 'finder'; } catch (Throwable $e) { $table = 'titles'; }
  return $table;
}

/** Titles that could match a reading as typed; name_tier and strict_tier then score them. */
function strict_candidates(array $r, array $types, ?int $year = null): array {
  $ph = implode(',', array_fill(0, count($types), '?'));
  $words = implode(' AND ', array_fill(0, count($r['words']), 'LOCATE(?, BINARY search_text)')); // byte by byte, twice as fast as LIKE
  $have = array_map(fn($w) => " $w", $r['words']);
  $run = addcslashes($r['run'], '%_\\');
  $when = $year === null ? '' : ' AND year BETWEEN ? AND ?';
  // Names that start with the words come first, so a short query keeps them inside the limit.
  return array_map('title_doc', q('SELECT ' . TITLE_COLS . ' FROM {T}' . finder() . " WHERE (($words) OR LOCATE(?, REPLACE(BINARY search_title, ' ', ''))) AND type IN ($ph)$when
    ORDER BY (search_title LIKE ? OR search_title LIKE ? OR search_title LIKE ? OR REPLACE(search_title, ' ', '') LIKE ?) DESC, popularity DESC LIMIT " . SEARCH_MOST,
    array_merge($have, [$r['run']], $types, $year === null ? [] : [$year - 1, $year + 1],
      [" {$r['text']}%", " the {$r['text']}%", " a {$r['text']}%", "$run%"])));
}

/** ['items' => rows, 'people' => rows, 'close' => bool, 'totalPages' => int]: see searchDocs in web/js/match.js. */
function search_catalog(string $text, array $types, bool $typos = true, int $page = 1): array {
  $query = parse_query($text);
  if (!$query['full']['words']) return ['items' => [], 'people' => [], 'close' => false, 'totalPages' => 1];
  $dated = $query['dated']; $who = $dated ?? $query['full'];
  $ph = implode(',', array_fill(0, count($types), '?'));

  $docs = strict_candidates($query['full'], $types);
  if ($dated) $docs = array_merge($docs, strict_candidates($dated, $types, $dated['year']));
  $items = ranked($docs, fn($d) => best_tier($query, $d, 'strict_tier'), SEARCH_MOST);
  if (!$items && $dated) $items = ranked(strict_candidates($dated, $types), fn($d) => strict_tier($dated, $d), SEARCH_MOST);

  $faces = ranked(array_map('person_doc', q('SELECT id, search_name, score FROM {T}people WHERE ('
    . implode(' AND ', array_fill(0, count($who['words']), 'LOCATE(?, BINARY search_name)')) . ") OR LOCATE(?, REPLACE(BINARY search_name, ' ', '')) ORDER BY score + 0 DESC LIMIT 400", // + 0: going through them by the index on score takes six times as long
    array_merge(array_map(fn($w) => " $w", $who['words']), [$who['run']]))), fn($d) => person_tier($who, $d['names'][0]), 8);

  $strict = count($items) + count($faces);
  if ($typos && (reset($items)[1] ?? 0) < SEARCH_STRONG && (reset($faces)[0] ?? 0) < SEARCH_EXACT) {
    // Typos can be anywhere in a word, which SQL can't look up: near.php finds what's worth comparing.
    $some = function (array $r) use ($types, $items) {
      foreach (Near::docs(preg_match('/[^\x00-\x7f]/', $r['run']) ? 'titles-other' : 'titles', $r) as $d) if (in_array($d['type'], $types, true) && !isset($items[$d['id']])) yield $d;
    };
    $near = ranked((function () use ($some, $query, $dated) { yield from $some($query['full']); if ($dated) yield from $some($dated); })(), fn($d) => best_tier($query, $d, 'close_tier'), 20);
    if (!$near && $dated) $near = ranked($some($dated), fn($d) => close_tier($dated, $d), 20);
    $items += $near;
    uasort($items, fn($a, $b) => $b[1] <=> $a[1]);
    $items = array_slice($items, 0, SEARCH_MOST, true);
    if (!$faces) {
      $faces = ranked(Near::docs('people', $who), fn($d) => close_tier($who, $d), 8);
    }
  }
  return ['items' => in_order('titles', array_slice(array_keys($items), ($page - 1) * SEARCH_SIZE, SEARCH_SIZE)), 'people' => in_order('people', array_keys($faces)),
    'close' => !$strict && ($items || $faces), 'totalPages' => max(1, (int)ceil(count($items) / SEARCH_SIZE))];
}

/** Full rows for these ids, in the same order. */
function in_order(string $table, array $ids): array {
  if (!$ids) return [];
  $byId = array_column(q("SELECT * FROM {T}$table WHERE id IN (" . implode(',', array_fill(0, count($ids), '?')) . ')', $ids), null, 'id');
  return array_values(array_filter(array_map(fn($id) => $byId[$id] ?? null, $ids)));
}
