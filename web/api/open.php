<?php
// Links people share: /film/Q44578, /list?n=Name&f=44578.t82, /poll/CODE, /match?n=Name&r=… and /puzzle (web/js/share.js; web/.htaccess sends them
// here). The app lives after a # that never reaches the server, so a message app would show every link the same. This
// page carries the name and poster for the preview, and moves people on to the app. server/open.mjs is the same for Node.
declare(strict_types=1);

function open_link(string $path): void {
  $title = 'Kinora'; $about = 'Keep track of the movies you watch.'; $image = ''; $to = '/';
  if (preg_match('#^film/(Q|tvm)(\d{1,12})$#D', $path, $m)) {
    $id = ($m[1] === 'Q' ? 'movie:Q' : 'tv:tvm') . $m[2];
    $to = "/#/title/$id";
    $r = q1('SELECT title, year, overview, description, poster FROM {T}titles WHERE id = ?', [$id]);
    if ($r) {
      $title = $r['title'] . ($r['year'] ? " ({$r['year']})" : '');
      $about = (string)($r['overview'] ?: $r['description']);
      $image = (string)$r['poster'];
    }
  } elseif ($path === 'list') {
    $name = is_string($_GET['n'] ?? null) ? mb_substr(trim($_GET['n']), 0, 60) : '';
    $f = is_string($_GET['f'] ?? null) && preg_match('/^t?\d{1,12}(\.t?\d{1,12}){0,99}$/D', $_GET['f']) ? $_GET['f'] : '';
    $to = '/#/shared?' . http_build_query(['n' => $name, 'f' => $f], '', '&', PHP_QUERY_RFC3986);
    $ids = array_map(fn($x) => $x[0] === 't' ? 'tv:tvm' . substr($x, 1) : "movie:Q$x", $f === '' ? [] : explode('.', $f));
    [$names, $image] = open_titles($ids);
    $title = $name ?: 'A list of films';
    $about = count($ids) . (count($ids) === 1 ? ' title: ' : ' titles: ') . $names;
  } elseif (preg_match('#^poll/([0-9A-HJKMNP-TV-Z]{8})$#D', $path, $m)) {
    require_once __DIR__ . '/poll.php';
    $to = "/#/poll/{$m[1]}";
    poll_tables();
    $p = poll_read($m[1], '');
    if ($p) {
      [$names, $image] = open_titles($p['films']);
      $title = "{$p['name']}: vote on what to watch";
      $about = $names;
    }
  } elseif ($path === 'puzzle') {
    $to = '/#/puzzle';
    $title = 'Guess today’s film';
    $about = 'One blurred poster, six guesses. A new film every day.';
  } elseif ($path === 'match') {
    $name = is_string($_GET['n'] ?? null) ? mb_substr(trim($_GET['n']), 0, 30) : '';
    $r = is_string($_GET['r'] ?? null) && preg_match('/^[1-9a][0-9a-z]{1,8}(\.[1-9a][0-9a-z]{1,8}){0,249}$/D', $_GET['r']) ? $_GET['r'] : '';
    $to = '/#/match?' . http_build_query(['n' => $name, 'r' => $r], '', '&', PHP_QUERY_RFC3986);
    $title = $name === '' ? 'Do we like the same films?' : "Do you and $name like the same films?";
    $about = 'Compare your film ratings on Kinora. No account needed.';
  }
  $e = fn(string $s) => htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
  if (mb_strlen($about) > 200) $about = mb_substr($about, 0, 199) . '…';
  $js = json_encode($to, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES);
  header('Content-Type: text/html; charset=utf-8');
  header('Cache-Control: no-cache');
  echo '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>', $e($title), '</title><meta name="robots" content="noindex"><meta name="description" content="', $e($about), '">',
    '<meta property="og:site_name" content="Kinora"><meta property="og:type" content="website"><meta property="og:title" content="', $e($title), '">',
    '<meta property="og:description" content="', $e($about), '">',
    $image !== '' ? '<meta property="og:image" content="' . $e($image) . '">' : '',
    '<meta name="twitter:card" content="summary"><style>body{background:#0e0e10;color:#fff;font:16px sans-serif;padding:24px}a{color:inherit}</style>',
    '<script>location.replace(', $js, ')</script></head><body><a href="', $e($to), '">', $e($title), ' on Kinora</a></body></html>';
  exit;
}

/** The first few names, and the first poster, of some titles. */
function open_titles(array $ids): array {
  if (!$ids) return ['', ''];
  $rows = [];
  foreach (q('SELECT id, title, poster FROM {T}titles WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')', $ids) as $r) $rows[$r['id']] = $r;
  $rows = array_values(array_filter(array_map(fn($id) => $rows[$id] ?? null, $ids)));
  $posters = array_values(array_filter(array_column($rows, 'poster')));
  return [implode(', ', array_slice(array_column($rows, 'title'), 0, 5)), $posters[0] ?? ''];
}
