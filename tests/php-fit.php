<?php
// For search.test.mjs: reads {queries, titles} as JSON on stdin and prints how well search.php says each query fits
// each title, as [strict, close], in the same order as fit() in web/js/match.js. Needs no database.
declare(strict_types=1);
require __DIR__ . '/../web/api/lib.php';
require __DIR__ . '/../web/api/search.php';
$in = json_decode(stream_get_contents(STDIN), true);
$docs = array_map(function ($t) {
  $all = norm_text($t['title']) . ' ' . norm_text($t['original_title'] ?? '') . ' ' . norm_text($t['people']);
  return title_doc($t + ['popularity' => 0, 'search_text' => " $all " . implode('', array_map(fn($n) => '| ' . norm_text($n) . ' ', $t['also']))]);
}, $in['titles']);
echo json_encode(array_map(function ($q) use ($docs) {
  $query = parse_query($q);
  return array_map(fn($d) => [best_tier($query, $d, 'strict_tier'), best_tier($query, $d, 'close_tier')], $docs);
}, $in['queries']));
