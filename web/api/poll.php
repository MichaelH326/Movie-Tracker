<?php
// Party polls (web/js/polls.js): a few films, and which of them each guest would watch. POST /api/poll, JSON in and out,
// one "action" per request:
//   create {name, starts, films, voter}   → {code, key}, and the poll. The key lets its maker end or delete it. starts:
//                                           when the party is, in UTC, as 2026-12-31T19:30Z, or '' when that's open
//   get    {code, voter}                  → the poll: {code, name, starts, open, films, counts, voters, mine}
//   vote   {code, voter, picks}           → the poll; voting again replaces the vote
//   add    {code, voter, film}            → the poll, with one more film
//   open   {code, key, open: true|false}  → the poll, ended or opened again
//   delete {code, key}                    → {ok}
// GET /api/calendar/CODE is the party as a calendar file.
// Errors: 400 "bad", 404 "unknown", 403 "key", 409 "closed" or "full", 507 "busy".
// Votes are anonymous: no one is asked for a name, and a poll only says how many want each film ("counts", in the order of
// "films"), how many voted, and what the device asking picked itself ("mine", null before it votes).
// Nobody signs in: the code in the link is what lets people in. "voter" is a random name each device makes up for itself; it
// and the key are stored hashed and never sent back. Polls are removed after 60 days. server/polls.mjs does the same
// for the Node server, and tests/polls.test.mjs checks both.
declare(strict_types=1);

const POLL_FILMS = 20;
const POLL_VOTERS = 50;
const POLL_DAYS = 60;
const POLL_MAX_NEW = 200; // new polls a day, from everyone together

function poll_text($s, int $max): ?string {
  if (!is_string($s) || !mb_check_encoding($s, 'UTF-8')) return null;
  return mb_substr(trim(preg_replace('/[\p{C}\s]+/u', ' ', $s)), 0, $max);
}
function poll_films($list): ?array {
  if (!is_array($list)) return null;
  foreach ($list as $id) if (!is_string($id) || !preg_match('/^(movie:Q|tv:tvm)\d{1,12}$/D', $id)) return null;
  return array_values(array_unique($list));
}
/** A time as the app sends it, "2026-12-31T19:30Z". '' for none, null for anything else. */
function poll_time($s): ?string {
  if ($s === '') return '';
  if (!is_string($s) || !preg_match('/^20\d\d-\d\d-\d\dT\d\d:\d\dZ$/D', $s)) return null;
  $d = DateTime::createFromFormat('!Y-m-d\TH:i\Z', $s, new DateTimeZone('UTC'));
  return $d && $d->format('Y-m-d\TH:i\Z') === $s ? $s : null;
}
/** Runs a write and says how many rows it changed. */
function poll_write(string $sql, array $params): int {
  $stmt = db()->prepare($sql);
  $stmt->bind_param(str_repeat('s', count($params)), ...$params);
  $stmt->execute();
  return $stmt->affected_rows;
}
function poll_tables(): void {
  $t = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
  $c = 'CHARACTER SET ascii COLLATE ascii_bin';
  db()->query("CREATE TABLE IF NOT EXISTS polls (code CHAR(8) $c NOT NULL PRIMARY KEY, secret CHAR(64) $c NOT NULL, name VARCHAR(80) NOT NULL,
    is_open TINYINT NOT NULL DEFAULT 1, created DATETIME NOT NULL, starts VARCHAR(17) $c NOT NULL DEFAULT '') $t");
  if (!q("SHOW COLUMNS FROM polls LIKE 'starts'")) db()->query("ALTER TABLE polls ADD COLUMN starts VARCHAR(17) $c NOT NULL DEFAULT ''"); // tables from before polls had a time
  db()->query("CREATE TABLE IF NOT EXISTS poll_films (n INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, code CHAR(8) $c NOT NULL, film VARCHAR(40) $c NOT NULL,
    UNIQUE KEY one (code, film)) $t");
  db()->query("CREATE TABLE IF NOT EXISTS poll_votes (n INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, code CHAR(8) $c NOT NULL, voter CHAR(64) $c NOT NULL,
    picks TEXT NOT NULL, UNIQUE KEY one (code, voter)) $t");
}
function poll_remove_old(): void {
  $old = gmdate('Y-m-d H:i:s', time() - POLL_DAYS * 86400);
  if (!q1('SELECT 1 AS x FROM polls WHERE created < ? LIMIT 1', [$old])) return;
  foreach (['poll_votes', 'poll_films'] as $t) poll_write("DELETE FROM $t WHERE code IN (SELECT code FROM polls WHERE created < ?)", [$old]);
  poll_write('DELETE FROM polls WHERE created < ?', [$old]);
}
function poll_read(string $code, string $voter): ?array {
  $p = q1('SELECT * FROM polls WHERE code = ?', [$code]);
  if (!$p) return null;
  $films = array_column(q('SELECT film FROM poll_films WHERE code = ? ORDER BY n', [$code]), 'film');
  $counts = array_fill_keys($films, 0);
  $mine = null;
  $votes = q('SELECT voter, picks FROM poll_votes WHERE code = ?', [$code]);
  foreach ($votes as $v) {
    $picks = jdec($v['picks']) ?? [];
    foreach ($picks as $f) if (isset($counts[$f])) $counts[$f]++;
    if ($v['voter'] === $voter) $mine = $picks;
  }
  return ['code' => $code, 'name' => $p['name'], 'starts' => $p['starts'], 'open' => (bool)$p['is_open'], 'films' => $films,
    'counts' => array_values($counts), 'voters' => count($votes), 'mine' => $mine];
}

function poll_api(): void {
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') send(405, ['error' => 'method']);
  $in = json_decode((string)file_get_contents('php://input', false, null, 0, 20000), true);
  if (!is_array($in)) send(400, ['error' => 'bad']);
  $action = $in['action'] ?? '';
  $voter = $in['voter'] ?? '';
  if ($voter !== '' && (!is_string($voter) || !preg_match('/^[a-z0-9]{16,40}$/D', $voter))) send(400, ['error' => 'bad']);
  $voter = $voter === '' ? '' : hash('sha256', "kinora-voter:$voter");
  poll_tables();
  poll_remove_old();

  if ($action === 'create') {
    $name = poll_text($in['name'] ?? null, 60); $films = poll_films($in['films'] ?? null); $starts = poll_time($in['starts'] ?? '');
    if (!$name || $starts === null || !$films || count($films) < 2 || count($films) > POLL_FILMS) send(400, ['error' => 'bad']);
    if ((int)q1('SELECT COUNT(*) AS n FROM polls WHERE created > ?', [gmdate('Y-m-d H:i:s', time() - 86400)])['n'] >= POLL_MAX_NEW) send(507, ['error' => 'busy']);
    $letters = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    $code = '';
    for ($i = 0; $i < 8; $i++) $code .= $letters[random_int(0, 31)];
    $key = bin2hex(random_bytes(16));
    poll_write('INSERT INTO polls (code, secret, name, created, starts) VALUES (?, ?, ?, ?, ?)', [$code, hash('sha256', "kinora-poll:$key"), $name, gmdate('Y-m-d H:i:s'), $starts]);
    foreach ($films as $f) poll_write('INSERT INTO poll_films (code, film) VALUES (?, ?)', [$code, $f]);
    send(200, ['key' => $key] + poll_read($code, $voter));
  }

  $code = $in['code'] ?? '';
  if (!is_string($code) || !preg_match('/^[0-9A-HJKMNP-TV-Z]{8}$/D', $code)) send(404, ['error' => 'unknown']);
  $poll = q1('SELECT * FROM polls WHERE code = ?', [$code]);
  if (!$poll) send(404, ['error' => 'unknown']);

  if ($action === 'vote' || $action === 'add') {
    if ($voter === '') send(400, ['error' => 'bad']);
    if (!$poll['is_open']) send(409, ['error' => 'closed']);
  }
  if ($action === 'vote') {
    $picks = poll_films($in['picks'] ?? null);
    if ($picks === null) send(400, ['error' => 'bad']);
    $films = array_column(q('SELECT film FROM poll_films WHERE code = ?', [$code]), 'film');
    $picks = json_encode(array_values(array_intersect($picks, $films)));
    $known = q1('SELECT 1 AS x FROM poll_votes WHERE code = ? AND voter = ?', [$code, $voter]);
    if (!$known && (int)q1('SELECT COUNT(*) AS n FROM poll_votes WHERE code = ?', [$code])['n'] >= POLL_VOTERS) send(409, ['error' => 'full']);
    poll_write('INSERT INTO poll_votes (code, voter, picks) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE picks = VALUES(picks)', [$code, $voter, $picks]);
  } elseif ($action === 'add') {
    $film = poll_films([$in['film'] ?? null]);
    if (!$film) send(400, ['error' => 'bad']);
    $films = array_column(q('SELECT film FROM poll_films WHERE code = ?', [$code]), 'film');
    if (!in_array($film[0], $films, true)) {
      if (count($films) >= POLL_FILMS) send(409, ['error' => 'full']);
      poll_write('INSERT IGNORE INTO poll_films (code, film) VALUES (?, ?)', [$code, $film[0]]);
    }
  } elseif ($action === 'open' || $action === 'delete') {
    $key = $in['key'] ?? '';
    if (!is_string($key) || !hash_equals($poll['secret'], hash('sha256', "kinora-poll:$key"))) send(403, ['error' => 'key']);
    if ($action === 'delete') {
      foreach (['poll_votes', 'poll_films', 'polls'] as $t) poll_write("DELETE FROM $t WHERE code = ?", [$code]);
      send(200, ['ok' => true]);
    }
    poll_write('UPDATE polls SET is_open = ? WHERE code = ?', [empty($in['open']) ? '0' : '1', $code]);
  } elseif ($action !== 'get') send(400, ['error' => 'bad']);

  send(200, poll_read($code, $voter));
}

/** The party as a calendar file, which phones and computers open in their own calendar. Three hours: a film, and people. */
function poll_calendar(string $code): void {
  poll_tables();
  $p = q1('SELECT name, starts, created FROM polls WHERE code = ?', [$code]);
  if (!$p || $p['starts'] === '') send(404, ['error' => 'unknown']);
  $host = preg_match('/^[\w.:-]+$/D', $_SERVER['HTTP_HOST'] ?? '') ? $_SERVER['HTTP_HOST'] : 'kinora';
  $start = strtotime($p['starts']);
  $text = addcslashes($p['name'], '\\,;');
  $lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kinora//Party poll//EN', 'BEGIN:VEVENT', "UID:poll-$code@$host",
    'DTSTAMP:' . gmdate('Ymd\THis\Z', strtotime($p['created'] . ' UTC')), 'DTSTART:' . gmdate('Ymd\THis\Z', $start), 'DTEND:' . gmdate('Ymd\THis\Z', $start + 3 * 3600),
    "SUMMARY:$text", "URL:https://$host/poll/$code", 'END:VEVENT', 'END:VCALENDAR'];
  header('Content-Type: text/calendar; charset=utf-8');
  header('Content-Disposition: inline; filename="movie-night.ics"');
  header('Cache-Control: no-cache');
  foreach ($lines as $l) { // lines hold 75 bytes; longer ones go on after a space
    while (strlen($l) > 73) { $part = mb_strcut($l, 0, 73, 'UTF-8'); echo $part, "\r\n"; $l = ' ' . substr($l, strlen($part)); }
    echo $l, "\r\n";
  }
  exit;
}
