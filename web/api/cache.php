<?php
// Ready-made answers, kept as files in api/cache/, so a busy day costs the database one query per page instead of one
// per visitor. The free host limits database use, running programs and files per account, so:
//   - an answer that's in the cache never opens the database
//   - when one gets old, a single request makes the new one while everyone else still gets the old one
//   - when the database doesn't answer, an old answer is better than none
//   - there are at most 4096 files: a new answer takes the place of whatever had the same slot
// A new version of the site or of the catalog starts with an empty cache. Only the public catalog goes through here,
// never libraries or polls.
declare(strict_types=1);

final class Cache {
  private static ?string $file = null;
  private static string $key = '';
  private static ?array $old = null; // [content type, body]
  private static string $control = 'no-cache';

  /** Answers from the cache and ends the request if it can. Otherwise what store() gets is kept for $seconds. */
  static function start(string $what, int $seconds, string $control): void {
    $dir = __DIR__ . '/cache';
    if (!is_dir($dir) && !@mkdir($dir)) return;
    $app = __DIR__ . '/../index.html';
    self::$key = implode('|', [$what, config()['catalog'] ?? '', filemtime(__FILE__), filemtime(__DIR__ . '/index.php'), is_file($app) ? filemtime($app) : 0]);
    self::$file = "$dir/" . substr(md5($what), 0, 3);
    self::$control = $control;
    $raw = @file_get_contents(self::$file);
    $parts = $raw ? explode("\n", $raw, 3) : [];
    if (count($parts) !== 3 || $parts[0] !== self::$key) return;
    $body = @gzdecode($parts[2]);
    if ($body === false) return;
    self::$old = [$parts[1], $body];
    if (time() - (int)@filemtime(self::$file) < $seconds) self::answer();
    // Too old. This request makes the new one; for the next 30 seconds the others see this one as fresh.
    @touch(self::$file, time() - $seconds + 30);
  }

  static function control(): string { return self::$control; }
  /** How long browsers may keep the answer. The host's Apache adds "max-age=0" to answers without an Expires of their own. */
  static function headers(string $control): void {
    header("Cache-Control: $control");
    if (preg_match('/max-age=(\d+)/', $control, $m)) header('Expires: ' . gmdate('D, d M Y H:i:s', time() + (int)$m[1]) . ' GMT');
  }

  static function store(string $type, string $body): void {
    if (self::$file === null) return;
    $tmp = self::$file . '.' . bin2hex(random_bytes(4));
    $all = self::$key . "\n$type\n" . gzencode($body, 6);
    // Renamed into place, so nobody reads half a file.
    if (@file_put_contents($tmp, $all) !== strlen($all) || !@rename($tmp, self::$file)) @unlink($tmp);
  }

  /** After an error: the old answer, if there is one. */
  static function rescue(): void { if (self::$old) self::answer(); }

  /** Forgets everything (install.php, when a new catalog goes live). */
  static function clear(): void { foreach (glob(__DIR__ . '/cache/*') ?: [] as $f) @unlink($f); }

  private static function answer(): void {
    header('Content-Type: ' . self::$old[0]);
    header('Access-Control-Allow-Origin: *');
    self::headers(self::$control);
    echo self::$old[1];
    exit;
  }
}
