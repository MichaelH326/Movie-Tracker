<?php
// The synced copies of people's libraries (web/js/sync.js). POST /api/sync, JSON in and out, one "action" per request:
//   create {code, data}       → {rev}                     409 "conflict" if the code is in use
//   pull   {code, rev}        → {rev} when rev is current, else {rev, data}
//   push   {code, rev, data}  → {rev}                     409 "conflict" if someone else wrote after rev
//   delete {code}             → {ok}                      other devices are then told "deleted" (410)
// Someone who signed in sends a "token" from Firebase instead of a code (account.php), and gets the library of their account.
// An unknown code gets 404 "unknown". server/sync.mjs does the same for the Node server; tests/sync.test.mjs checks both.
//
// Merging happens on the devices; the server only stores the latest copy and refuses writes based on an older one.
// The code is the only key, so it's stored hashed. Everything is POST: InfinityFree blocks PUT and DELETE, and codes
// stay out of the access log. The table isn't one of the catalog's (TABLES in lib.php), so installs never touch it.
declare(strict_types=1);

const SYNC_MAX = 3 * 1024 * 1024;           // one library, as JSON: about 5,000 titles
// All of them, compressed: the catalog shares this database. Anyone can make up a code, so libraries under a code have a
// share of their own: filling it doesn't stop people who signed in from saving. New libraries a day are counted apart, too.
const SYNC_MAX_TOTAL = 100 * 1024 * 1024;
const SYNC_MAX_CODES = 40 * 1024 * 1024;
const SYNC_MAX_NEW = 200;

function sync_api(): void {
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') send(405, ['error' => 'method']);
  $raw = (string)file_get_contents('php://input');
  $in = json_decode($raw, true);
  $code = is_array($in) ? ($in['code'] ?? null) : null;
  $account = is_array($in) && is_string($in['token'] ?? null);
  if ($account) {
    require_once __DIR__ . '/account.php';
    $id = hash('sha256', 'kinora-account:' . account_id($in['token']));
  } else {
    if (!is_string($code) || !preg_match('/^[0-9A-HJKMNP-TV-Z]{20}$/D', $code)) send(400, ['error' => 'bad']);
    $id = hash('sha256', "kinora-sync:$code");
  }
  $action = $in['action'] ?? '';

  $blob = null;
  if ($action === 'create' || $action === 'push') {
    $data = $in['data'] ?? null;
    if (!is_string($data) || $data === '' || $data[0] !== '{') send(400, ['error' => 'bad']);
    if (strlen($data) > SYNC_MAX) send(413, ['error' => 'big']);
    $blob = gzencode($data, 6);
  }

  sync_table($blob !== null);
  $now = gmdate('Y-m-d H:i:s');
  $mine = $account ? 1 : 0;
  $fits = function (int $more) use ($mine): bool {
    $use = q1('SELECT IFNULL(SUM(size), 0) AS total, IFNULL(SUM(IF(account = 0, size, 0)), 0) AS codes FROM sync_libraries');
    return (int)$use['total'] + $more <= SYNC_MAX_TOTAL && ($mine || (int)$use['codes'] + $more <= SYNC_MAX_CODES);
  };

  if ($action === 'create') {
    $fresh = (int)q1('SELECT COUNT(*) AS n FROM sync_libraries WHERE created > ? AND account = ?', [gmdate('Y-m-d H:i:s', time() - 86400), $mine])['n'];
    if ($fresh >= SYNC_MAX_NEW || !$fits(strlen($blob))) send(507, ['error' => 'full']);
    $line = bin2hex(random_bytes(4));
    $made = sync_write('INSERT IGNORE INTO sync_libraries (id, line, n, data, size, created, updated, account) VALUES (?, ?, 1, ?, ?, ?, ?, ?)',
      [$id, $line, $blob, strlen($blob), $now, $now, $mine]);
    // An account can start again after its library was deleted. A code can't: it may still be in use on other devices.
    if (!$made && $account) $made = sync_write('UPDATE sync_libraries SET line = ?, n = 1, data = ?, size = ?, created = ?, updated = ? WHERE id = ? AND data IS NULL',
      [$line, $blob, strlen($blob), $now, $now, $id]);
    if (!$made) send(409, ['error' => 'conflict']);
    send(200, ['rev' => "$line.1"]);
  }

  $row = q1('SELECT line, n, data FROM sync_libraries WHERE id = ?', [$id]);
  if (!$row) send(404, ['error' => 'unknown']);
  if ($row['data'] === null && $account && ($in['rev'] ?? '') === '') send(404, ['error' => 'unknown']); // signing in anew
  if ($row['data'] === null) send(410, ['error' => 'deleted']);
  $rev = "{$row['line']}.{$row['n']}";

  if ($action === 'pull') {
    if (($in['rev'] ?? '') === $rev) send(200, ['rev' => $rev]);
    send(200, ['rev' => $rev, 'data' => gzdecode($row['data'])]);
  }

  if ($action === 'push') {
    if (($in['rev'] ?? '') !== $rev) send(409, ['error' => 'conflict']);
    $more = strlen($blob) - strlen($row['data']);
    if ($more > 0 && !$fits($more)) send(507, ['error' => 'full']);
    $n = (int)$row['n'];
    // The revision is checked again in the write itself, in case another device got in since the read above.
    $wrote = sync_write('UPDATE sync_libraries SET data = ?, size = ?, n = n + 1, updated = ?, account = ? WHERE id = ? AND line = ? AND n = ? AND data IS NOT NULL',
      [$blob, strlen($blob), $now, $mine, $id, $row['line'], $n]);
    if (!$wrote) send(409, ['error' => 'conflict']);
    send(200, ['rev' => $row['line'] . '.' . ($n + 1)]);
  }

  if ($action === 'delete') {
    // The row stays, empty, so other devices learn that it was deleted rather than lost.
    sync_write('UPDATE sync_libraries SET data = NULL, size = 0, n = n + 1, updated = ? WHERE id = ?', [$now, $id]);
    send(200, ['ok' => true]);
  }

  send(400, ['error' => 'bad']);
}

/** Makes the table if it isn't there. Before a write, also gives tables from before accounts their own space. */
function sync_table(bool $writing = true): void {
  db()->query('CREATE TABLE IF NOT EXISTS sync_libraries (
    id CHAR(64) CHARACTER SET ascii NOT NULL PRIMARY KEY, line CHAR(8) CHARACTER SET ascii NOT NULL, n INT UNSIGNED NOT NULL,
    data MEDIUMBLOB NULL, size INT UNSIGNED NOT NULL, created DATETIME NOT NULL, updated DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
  if ($writing && !q("SHOW COLUMNS FROM sync_libraries LIKE 'account'")) {
    try { db()->query('ALTER TABLE sync_libraries ADD COLUMN account TINYINT NOT NULL DEFAULT 0'); } catch (mysqli_sql_exception $e) { /* another request just did */ }
  }
}

/** Run a write and say how many rows it changed. */
function sync_write(string $sql, array $params): int {
  $stmt = db()->prepare($sql);
  $types = '';
  foreach ($params as $p) $types .= is_int($p) ? 'i' : 's';
  $stmt->bind_param($types, ...$params);
  $stmt->execute();
  return $stmt->affected_rows;
}
