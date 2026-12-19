<?php
// Copy to config.php (never commit it). The deploy workflow writes config.php from repository secrets.
return [
  'host' => 'sql110.infinityfree.com',
  'port' => 3306,
  'user' => 'if0_00000000',
  'password' => 'your MySQL password',
  'database' => 'if0_00000000_Movies',
];
