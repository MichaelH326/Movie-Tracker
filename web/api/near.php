<?php
// Finds the few titles and people a mistyped search could mean, for close_tier in search.php to score. Reading and
// comparing all 170,000 of them for each search took seconds. Instead, what typos are compared with is kept as plain text
// in api/cache/, one line for each title or person, and looked through with PHP's own text functions:
//   - every different word in one file, to see which of them are near a typed word
//   - the lines themselves, to find the ones with such a word
//   - every name without its spaces, for "god fathr" and "thegodfathr"
// The first typo after the catalog changes writes the files. This only leaves out what close_tier would turn down.
declare(strict_types=1);

const NEAR_PART = 2000000; // bytes in a file: the host doesn't like large ones, and only one is in memory at a time

/** A pattern for what's within $k edits of $s, or starts with something that is; it lets some others through.
 *  Of $k + 1 pieces of $s, one is left as it was and about where it was, or at most has its last letter swapped with the next. */
function near_pattern(string $s, int $k): string {
  $a = mb_str_split($s); $n = count($a); $ways = [];
  $wide = strlen($s) === $n ? 4 * $k : $k; // counting bytes, an extra letter can be four
  for ($i = 0; $i <= $k; $i++) {
    $from = intdiv($i * $n, $k + 1); $to = intdiv(($i + 1) * $n, $k + 1);
    $piece = implode('', array_slice($a, $from, $to - $from)); $ends = [$piece];
    if ($i < $k) $ends[] = implode('', array_slice($a, $from, $to - $from - 1)) . $a[$to];
    foreach ($ends as $e) $ways[] = '[^\n\t]{' . max(0, $from - $k) . ',' . ($from + $wide) . '}' . preg_quote($e, '/');
  }
  return '/\n(?:' . implode('|', $ways) . ')[^\n]*/' . (strlen($s) === $n ? '' : 'u');
}

/** What typos are compared with. $kind: 'people', or 'titles' and 'titles-other', whose other names are in Latin and in other letters. */
final class Near {
  private static array $made = [];

  /** The docs (title_doc, person_doc) that could be near this reading. */
  static function docs(string $kind, array $r): Generator {
    $files = self::files($kind); $found = [];
    // Every typed word has to be near one of theirs, so looking for the longest is enough.
    $word = array_reduce($r['words'], fn($a, $w) => mb_strlen($w) > mb_strlen($a) ? $w : $a, '');
    $like = [" $word"]; $k = slack(mb_strlen($word));
    if (mb_strlen($word) === 3) { $x = mb_str_split($word); array_push($like, " $x[1]$x[0]$x[2] ", " $x[0]$x[2]$x[1] "); }
    elseif ($k) foreach ($files['words'] as $words) {
      preg_match_all(near_pattern($word, $k), $words(), $m);
      foreach ($m[0] as $w) if (word_edits($word, $w = substr($w, 1))) $like[] = " $w ";
    }
    $k = slack(mb_strlen($r['run']));
    if ($k) foreach ($files['runs'] as $runs) {
      preg_match_all(near_pattern($r['run'], $k), $runs(), $m);
      foreach ($m[0] as $line) { [, $part, $at] = explode("\t", $line); $found[(int)$part][(int)$at] = true; }
    }
    foreach ($files['lines'] as $i => $lines) {
      $text = $lines(); $here = $found[$i] ?? [];
      foreach ($like as $w) for ($at = 0; ($at = strpos($text, $w, $at)) !== false; ) {
        $here[strrpos($text, "\n", $at - strlen($text)) + 1] = true;
        $at = strpos($text, "\n", $at);
        if ($at === false) break;
      }
      foreach ($here as $at => $_) yield self::doc(substr($text, $at, strcspn($text, "\n", $at)));
    }
  }

  private static function line(array $d): string {
    return implode("\t", [$d['id'], $d['type'] ?? '', $d['year'] ?? '', $d['bonus'], implode('|', $d['names']), $d['text'] ?? ' ' . $d['names'][0] . ' ']);
  }
  private static function doc(string $line): array {
    [$id, $type, $year, $bonus, $names, $text] = explode("\t", $line);
    $d = ['id' => $id, 'names' => explode('|', $names), 'bonus' => (float)$bonus];
    return $type === '' ? $d : $d + ['type' => $type, 'year' => (int)$year, 'text' => $text, 'others' => array_map('trim', array_slice(explode('| ', $text), 1))];
  }

  /** ['words' => [function => text, …], 'runs' => …, 'lines' => …], written first if they aren't there for this catalog. */
  private static function files(string $kind): array {
    if (isset(self::$made[$kind])) return self::$made[$kind];
    $dir = __DIR__ . '/cache';
    $now = substr(md5(json_encode([q("SELECT k, v FROM {T}meta WHERE k IN ('data_version', 'fresh') ORDER BY k"), filemtime(__FILE__), filemtime(__DIR__ . '/search.php')])), 0, 12);
    $base = "$dir/near-$now-$kind";
    $list = json_decode((string)@file_get_contents("$base.json"), true);
    $out = [];
    foreach ($list ?: [] as $what => $sizes) foreach ($sizes as $i => $size) {
      if (@filesize("$base-$what-$i") !== $size) { $list = null; break 2; } // not all of it arrived
      $out[$what][] = fn() => (string)file_get_contents("$base-$what-$i");
    }
    return self::$made[$kind] = $list ? $out : self::make($kind, $base);
  }

  private static function make(string $kind, string $base): array {
    foreach (glob(dirname($base) . '/near-*') ?: [] as $f) if (!str_starts_with($f, substr($base, 0, -strlen($kind)))) @unlink($f); // an earlier catalog's
    $out = ['words' => [], 'runs' => [], 'lines' => []]; $text = ['runs' => '', 'lines' => '']; $words = []; $sizes = []; $ok = true;
    // Each part leaves memory as soon as it's written. Should the host refuse a file, this search does without.
    $keep = function (string $what, string $s) use (&$out, &$sizes, &$ok, $base): void {
      $i = count($out[$what]); $sizes[$what][] = strlen($s);
      $done = self::write("$base-$what-$i", $s); $ok = $ok && $done;
      $out[$what][] = $done ? fn() => (string)file_get_contents("$base-$what-$i") : fn() => $s;
    };
    foreach (self::everything($kind) as $d) {
      $part = count($out['lines']); $at = strlen($text['lines']) + 1;
      $text['lines'] .= "\n" . self::line($d);
      foreach ([...$d['names'], ...($d['others'] ?? [])] as $name) $text['runs'] .= "\n" . squash(lead($name)) . "\t$part\t$at";
      foreach (explode(' ', $d['text'] ?? $d['names'][0]) as $w) $words[$w] = true;
      foreach ($text as $what => $s) if (strlen($s) > NEAR_PART) { $keep($what, $s); $text[$what] = ''; }
      unset($s);
    }
    foreach ($text as $what => $s) $keep($what, $s);
    unset($words[''], $words['|']);
    $keep('words', "\n" . implode("\n", array_keys($words)));
    if ($ok) self::write("$base.json", json_encode($sizes));
    return $out;
  }
  /** Renamed into place, so nobody reads half a file. */
  private static function write(string $file, string $text): bool {
    $tmp = $file . '.' . bin2hex(random_bytes(4));
    if (@file_put_contents($tmp, $text) === strlen($text) && @rename($tmp, $file)) return true;
    @unlink($tmp);
    return false;
  }

  private static function everything(string $kind): Generator {
    if ($kind === 'people') { foreach (rows('SELECT id, search_name, score FROM {T}people') as $r) yield person_doc($r); return; }
    $letters = ['run' => $kind === 'titles' ? 'a' : 'я'];
    foreach (rows('SELECT type, ' . TITLE_COLS . ' FROM {T}' . finder()) as $r) yield like_typed($letters, title_doc($r)) + ['type' => $r['type']];
  }
}
