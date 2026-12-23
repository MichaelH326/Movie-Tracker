<?php
// Loads the catalog exported by scripts/export-mysql.mjs (uploaded to api/data/<version>/) into MySQL, one step per request
// so each stays inside shared-hosting time limits:
//   ?token=…&step=status       live and uploaded data versions
//   ?token=…&step=0            create empty staging tables (kn_*)
//   ?token=…&step=N            load chunk N into staging
//   ?token=…&step=fresh        add the day's new films (scripts/fresh.mjs) to the live tables
//   ?token=…&step=finish       record the version, swap staging in for the live tables (k_*), drop the old ones
// The deploy workflow drives these in order. The token is derived from the database password, so only someone who
// holds it (the workflow, through its secret) can run an install.
declare(strict_types=1);
require __DIR__ . '/lib.php';

try {
  $c = config();
  $token = hash('sha256', 'kinora-install:' . $c['password']);
  if (!hash_equals($token, (string)($_GET['token'] ?? ''))) send(403, ['error' => 'Forbidden']);
  @set_time_limit(120);

  // Each data version is uploaded to its own folder (api/data/<catalog>/); config.php names the current one.
  $dir = __DIR__ . '/data' . (isset($c['catalog']) ? '/' . basename((string)$c['catalog']) : '');
  $manifest = json_decode((string)@file_get_contents("$dir/manifest.json"), true);
  if (!$manifest) send(500, ['error' => 'No catalog data uploaded (api/data/manifest.json)']);
  $step = (string)($_GET['step'] ?? 'status');
  $tables = fn(string $prefix) => array_map(fn($t) => "`$prefix$t`", TABLES);
  $exists = function (string $name): bool {
    return (bool)db()->query("SHOW TABLES LIKE '" . db()->real_escape_string($name) . "'")->num_rows;
  };
  $run = function (string $sql, string $prefix): void {
    $sql = trim($sql);
    if ($sql === '') return;
    db()->query(preg_replace('/\{P\}/', $prefix, $sql, str_starts_with($sql, 'DELETE') ? -1 : 1)); // only the table name, never data inside a statement that adds or changes
  };

  if ($step === 'status') {
    $live = $exists(LIVE . 'meta') ? (q1("SELECT v FROM {T}meta WHERE k = 'data_version'")['v'] ?? null) : null;
    send(200, ['live' => $live, 'uploaded' => $manifest['version'], 'chunks' => count($manifest['chunks'])]);
  }

  if ($step === 'fresh') {
    $file = glob(__DIR__ . '/data/fresh/fresh-*.sql.gz')[0] ?? null;
    if (!$file) send(404, ['error' => 'No fresh films uploaded']);
    $sql = (string)@gzdecode((string)file_get_contents($file));
    // The host sometimes stores an upload empty or cut short: the name says what should be inside.
    if (!str_contains($file, substr(sha1($sql), 0, 12))) send(500, ['error' => 'The file with fresh films arrived damaged']);
    $have = q1("SELECT v FROM {T}meta WHERE k = 'fresh'")['v'] ?? '';
    if ($have === basename($file)) send(200, ['ok' => true, 'added' => 0, 'same' => true]);
    $films = fn(): int => (int)q1('SELECT COUNT(*) AS n FROM {T}titles')['n'];
    $before = $films();
    db()->begin_transaction(); // all of it or nothing: people are using these tables
    foreach (explode("\n--;;\n", $sql) as $stmt) $run($stmt, LIVE);
    if ($exists(LIVE . 'finder')) {
      db()->query('REPLACE INTO `' . LIVE . 'finder` (' . FINDER_COLS . ') SELECT ' . FINDER_COLS . ' FROM `' . LIVE . 'titles`');
      db()->query('DELETE f FROM `' . LIVE . 'finder` f LEFT JOIN `' . LIVE . 'titles` t ON t.id = f.id WHERE t.id IS NULL');
    }
    db()->query("REPLACE INTO `" . LIVE . "meta` (k, v) VALUES ('fresh', '" . db()->real_escape_string(basename($file)) . "')");
    db()->commit();
    Cache::clear();
    send(200, ['ok' => true, 'added' => $films() - $before]);
  }

  if ($step === '0') {
    db()->query('DROP TABLE IF EXISTS ' . implode(', ', $tables(STAGE)));
    foreach (explode("\n--;;\n", (string)file_get_contents("$dir/schema.sql")) as $sql) $run($sql, STAGE);
    send(200, ['ok' => true, 'next' => 1]);
  }

  if ($step === 'finish') {
    db()->query("REPLACE INTO `" . STAGE . "meta` (k, v) VALUES ('data_version', '" . db()->real_escape_string($manifest['version']) . "')");
    // Sanity check before going live: every table has the rows the export said it would.
    foreach ($manifest['counts'] as $t => $n) {
      $have = (int)db()->query("SELECT COUNT(*) AS n FROM `" . STAGE . "$t`")->fetch_assoc()['n'];
      if ($t !== 'meta' && $have !== (int)$n) send(500, ['error' => "Staging table $t has $have rows, expected $n"]);
    }
    db()->query('DROP TABLE IF EXISTS `' . STAGE . 'finder`');
    db()->query('CREATE TABLE `' . STAGE . 'finder` (id VARCHAR(40) NOT NULL PRIMARY KEY) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci SELECT ' . FINDER_COLS . ' FROM `' . STAGE . 'titles` ORDER BY id');
    db()->query('DROP TABLE IF EXISTS ' . implode(', ', $tables(OLD)));
    $renames = [];
    foreach (TABLES as $t) {
      if ($exists(LIVE . $t)) $renames[] = '`' . LIVE . "$t` TO `" . OLD . "$t`";
      $renames[] = '`' . STAGE . "$t` TO `" . LIVE . "$t`";
    }
    db()->query('RENAME TABLE ' . implode(', ', $renames)); // one statement: the swap is atomic
    db()->query('DROP TABLE IF EXISTS ' . implode(', ', $tables(OLD)));
    Cache::clear();
    send(200, ['ok' => true, 'done' => true, 'version' => $manifest['version']]);
  }

  $n = (int)$step;
  if ($n < 1 || $n > count($manifest['chunks'])) send(400, ['error' => 'Unknown step']);
  $file = "$dir/" . basename($manifest['chunks'][$n - 1]['file']);
  $sql = gzdecode((string)file_get_contents($file));
  if ($sql === false) send(500, ['error' => "Couldn't read $file"]);
  $count = 0;
  foreach (explode("\n--;;\n", $sql) as $stmt) { $run($stmt, STAGE); $count++; }
  send(200, ['ok' => true, 'chunk' => $n, 'statements' => $count, 'next' => $n < count($manifest['chunks']) ? $n + 1 : 'finish']);
} catch (Throwable $e) {
  send(500, ['error' => $e->getMessage()]);
}
