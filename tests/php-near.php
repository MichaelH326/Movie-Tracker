<?php
// For search.test.mjs: prints the typos that near.php would leave out although search.php counts them as near. Needs no database.
declare(strict_types=1);
require __DIR__ . '/../web/api/lib.php';
require __DIR__ . '/../web/api/search.php';
mt_srand(7);
$missed = [];
foreach (json_decode(stream_get_contents(STDIN), true) as $word) for ($n = 0; $n < 200; $n++) {
  $a = mb_str_split($word); $k = slack(count($a));
  for ($e = mt_rand(1, $k); $e > 0; $e--) {
    $i = mt_rand(0, count($a) - 2); $other = ['e', 's', 'ø', 'и', $a[mt_rand(0, count($a) - 1)]][mt_rand(0, 4)];
    match (mt_rand(0, 3)) {
      0 => array_splice($a, $i, 1),
      1 => array_splice($a, $i, 0, [$other]),
      2 => [$a[$i], $a[$i + 1]] = [$a[$i + 1], $a[$i]],
      3 => $a[$i] = $other,
    };
  }
  $typed = implode('', $a); $k = slack(count($a));
  if (!$k) continue;
  $near = word_edits($typed, $word) || edits($typed, $word) <= $k || edits($typed, $word . 'returns', true) <= $k;
  if ($near && !preg_match(near_pattern($typed, $k), "\nother\n{$word}returns\t0\t1")) $missed[] = "$typed for $word";
}
echo json_encode($missed, JSON_UNESCAPED_UNICODE);
