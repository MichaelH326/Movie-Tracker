<?php
// What videos on the web are, as people using the browser extension have confirmed (extension/src/background.js), so the
// next person with the same video gets the right question. POST /api/watched, JSON in and out, one "action" per request:
//   look     {video, of}                              → {title, s, e}, or {title: null} while too few people agree
//   confirm  {video, of, title, s, e, viewer}         → {ok}; confirming again replaces what that viewer said before
//   withdraw {video, viewer}                          → {ok}
// Errors: 400 "bad", 507 "busy".
// "video" is a hash of the video's address, which can't be turned back into it; "of" its length in seconds. "viewer" is a
// random name each browser makes up. It's stored hashed together with the video, so nobody's videos can be put side by side.
// Against false entries: three people on three different networks have to say the same, and no more than one in four
// something else, about a video of the same length. The network is kept as a hash that only works for that one video.
// Entries are removed after 400 days. server/watched.mjs does the same for the Node server; tests/watched.test.mjs checks both.
declare(strict_types=1);

const WATCHED_PEOPLE = 3;
const WATCHED_AGREE = 0.75;
const WATCHED_SAME_LENGTH = 0.03;
const WATCHED_DAYS = 400;
const WATCHED_MOST = 200;     // people for one video
const WATCHED_MAX_NEW = 3000; // a day, from everyone together

function watched_write(string $sql, array $params): void {
  $stmt = db()->prepare($sql);
  $stmt->bind_param(str_repeat('s', count($params)), ...$params);
  $stmt->execute();
}
/** The value most people gave, if that's nearly all of them: [value, how many]. votes: [[value, person]]. */
function watched_most(array $votes): array {
  $people = [];
  foreach ($votes as [$value, $person]) $people[$value][$person] = true;
  $n = array_map('count', $people);
  arsort($n);
  $value = array_key_first($n);
  return $n && $n[$value] >= WATCHED_AGREE * array_sum($n) ? [(string)$value, $n[$value]] : [null, 0];
}
/** One home counts once: with IPv6 that's the first half of the address. */
function watched_network(): string {
  $ip = $_SERVER['REMOTE_ADDR'] ?? '';
  // Behind a proxy on the same machine, that proxy knows who it is.
  if (in_array($ip, ['127.0.0.1', '::1'], true) && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) $ip = trim(explode(',', $_SERVER['HTTP_X_FORWARDED_FOR'])[0]);
  $raw = @inet_pton($ip);
  return $raw !== false && strlen($raw) === 16 ? bin2hex(substr($raw, 0, 8)) : $ip;
}

function watched_api(): void {
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') send(405, ['error' => 'method']);
  $in = json_decode((string)file_get_contents('php://input', false, null, 0, 2000), true);
  $video = is_array($in) ? $in['video'] ?? null : null;
  if (!is_string($video) || !preg_match('/^[0-9a-f]{64}$/D', $video)) send(400, ['error' => 'bad']);
  $whole = fn(string $k, int $max) => is_int($in[$k] ?? null) && $in[$k] >= 0 && $in[$k] <= $max;
  $action = $in['action'] ?? '';
  $today = intdiv(time(), 86400);
  $c = 'CHARACTER SET ascii COLLATE ascii_bin';
  db()->query("CREATE TABLE IF NOT EXISTS watched (video CHAR(64) $c NOT NULL, viewer CHAR(64) $c NOT NULL, net CHAR(16) $c NOT NULL, title VARCHAR(20) $c NOT NULL,
    s SMALLINT UNSIGNED NOT NULL, e SMALLINT UNSIGNED NOT NULL, len MEDIUMINT UNSIGNED NOT NULL, day SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (video, viewer), KEY day (day)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");

  if ($action === 'look') {
    if (!$whole('of', 86400)) send(400, ['error' => 'bad']);
    $rows = array_filter(q('SELECT title, s, e, len, net FROM watched WHERE video = ? AND day > ?', [$video, $today - WATCHED_DAYS]),
      fn($r) => abs($r['len'] - $in['of']) <= max($r['len'], $in['of']) * WATCHED_SAME_LENGTH);
    [$title, $n] = watched_most(array_map(fn($r) => [$r['title'], $r['net']], $rows));
    if ($n < WATCHED_PEOPLE) send(200, ['title' => null]);
    [$at, $n] = watched_most(array_map(fn($r) => ["{$r['s']} {$r['e']}", $r['net']], array_filter($rows, fn($r) => $r['title'] === $title)));
    [$s, $e] = $n >= WATCHED_PEOPLE ? array_map('intval', explode(' ', $at)) : [0, 0]; // one address for every episode: only the show is sure
    send(200, ['title' => $title, 's' => $s, 'e' => $e]);
  }

  $viewer = $in['viewer'] ?? null;
  if (!is_string($viewer) || !preg_match('/^[a-z0-9]{16,40}$/D', $viewer)) send(400, ['error' => 'bad']);
  $viewer = hash('sha256', "kinora-viewer:$video:$viewer");
  if ($action === 'withdraw') {
    watched_write('DELETE FROM watched WHERE video = ? AND viewer = ?', [$video, $viewer]);
    send(200, ['ok' => true]);
  }
  $title = $in['title'] ?? null;
  if ($action !== 'confirm' || !is_string($title) || !preg_match('/^(movie:Q|tv:tvm)\d{1,12}$/D', $title) || !$whole('of', 86400) || $in['of'] < 600 || !$whole('s', 999) || !$whole('e', 9999)) send(400, ['error' => 'bad']);
  watched_write('DELETE FROM watched WHERE day <= ?', [$today - WATCHED_DAYS]);
  if (!q1('SELECT 1 AS x FROM watched WHERE video = ? AND viewer = ?', [$video, $viewer])
    && ((int)q1('SELECT COUNT(*) AS n FROM watched WHERE video = ?', [$video])['n'] >= WATCHED_MOST || (int)q1('SELECT COUNT(*) AS n FROM watched WHERE day = ?', [$today])['n'] >= WATCHED_MAX_NEW)) send(507, ['error' => 'busy']);
  // The database's password is the salt: it isn't in the database, so a copy of that alone says nothing about networks.
  $net = substr(hash('sha256', config()['password'] . ":$video:" . watched_network()), 0, 16);
  watched_write('INSERT INTO watched (video, viewer, net, title, s, e, len, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE net = VALUES(net), title = VALUES(title), s = VALUES(s), e = VALUES(e), len = VALUES(len), day = VALUES(day)',
    [$video, $viewer, $net, $title, $in['s'], $in['e'], $in['of'], $today]);
  send(200, ['ok' => true]);
}
