<?php
// Copies people's libraries (table sync_libraries, sync.php) out for the daily backup, and puts them back when they were
// lost. Only scripts/backup.mjs calls this, from .github/workflows/backup.yml. POST, JSON in and out:
//   {token, after}                → {total, rows, next}      the next libraries by id; next is null after the last
//   {token, restore, taken, lost} → {put, kept}              rows as they came; taken is when the backup was made
// The token comes from the database password, as install.php's does, but is sent in the body: addresses end up in logs.
//
// Restoring adds libraries that are missing and leaves the ones that are there. With "lost" (the whole database was lost),
// it also replaces libraries started since the backup: a device that had nothing left may have saved an empty one.
// A library that was deleted on purpose stays deleted either way. One that is put back gets a new line, so every device
// combines it with its own copy, as in a first sync, and nothing is removed from either.
declare(strict_types=1);
require __DIR__ . '/lib.php';
require __DIR__ . '/sync.php';

const BACKUP_BYTES = 2 * 1024 * 1024; // of libraries in one answer, unless a single one is bigger

try {
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') send(405, ['error' => 'method']);
  $in = json_decode((string)file_get_contents('php://input'), true);
  $token = is_array($in) && is_string($in['token'] ?? null) ? $in['token'] : '';
  if (!hash_equals(hash('sha256', 'kinora-backup:' . config()['password']), $token)) send(403, ['error' => 'Forbidden']);
  @set_time_limit(120);
  header('Cache-Control: no-store');

  if (isset($in['restore'])) {
    $taken = $in['taken'] ?? null;
    $date = '/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/D';
    if (!is_array($in['restore']) || !is_string($taken) || !preg_match($date, $taken)) send(400, ['error' => 'bad']);
    $rows = [];
    foreach ($in['restore'] as $r) { // all are checked before any is written
      $blob = is_string($r['data'] ?? null) ? base64_decode($r['data'], true) : null;
      if (!is_string($r['id'] ?? null) || !preg_match('/^[0-9a-f]{64}$/D', $r['id']) || $blob === false || ($blob !== null && @gzdecode($blob) === false)
        || !preg_match($date, (string)($r['created'] ?? '')) || !preg_match($date, (string)($r['updated'] ?? ''))) send(400, ['error' => 'bad']);
      $rows[] = [$r['id'], bin2hex(random_bytes(4)), $blob, strlen((string)$blob), $r['created'], $r['updated'], empty($r['account']) ? 0 : 1];
    }
    sync_table();
    $put = 0;
    db()->begin_transaction();
    foreach ($rows as [$id, $line, $blob, $size, $created, $updated, $account]) {
      $done = sync_write('INSERT IGNORE INTO sync_libraries (id, line, n, data, size, created, updated, account) VALUES (?, ?, 1, ?, ?, ?, ?, ?)',
        [$id, $line, $blob, $size, $created, $updated, $account]);
      if (!$done && $blob !== null && !empty($in['lost'])) {
        $done = sync_write('UPDATE sync_libraries SET line = ?, n = 1, data = ?, size = ?, created = ?, updated = ? WHERE id = ? AND data IS NOT NULL AND created > ?',
          [$line, $blob, $size, $created, $updated, $id, $taken]);
      }
      $put += $done;
    }
    db()->commit();
    send(200, ['put' => $put, 'kept' => count($rows) - $put]);
  }

  $after = $in['after'] ?? '';
  if (!is_string($after)) send(400, ['error' => 'bad']);
  if (!q("SHOW TABLES LIKE 'sync_libraries'")) send(500, ['error' => 'There is no table with libraries']);
  $ids = [];
  $bytes = 0;
  foreach (q('SELECT id, size FROM sync_libraries WHERE id > ? ORDER BY id LIMIT 500', [$after]) as $r) {
    if ($ids && $bytes + (int)$r['size'] > BACKUP_BYTES) break;
    $ids[] = $r['id'];
    $bytes += (int)$r['size'];
  }
  $rows = $ids ? q('SELECT id, data, created, updated, account FROM sync_libraries WHERE id > ? AND id <= ? ORDER BY id', [$after, end($ids)]) : [];
  foreach ($rows as &$r) {
    $r['data'] = $r['data'] === null ? null : base64_encode($r['data']);
    $r['account'] = (int)$r['account'];
  }
  unset($r);
  send(200, ['total' => (int)q1('SELECT COUNT(*) AS n FROM sync_libraries')['n'], 'rows' => $rows, 'next' => $ids ? end($ids) : null]);
} catch (Throwable $e) {
  send(500, ['error' => $e->getMessage()]);
}
