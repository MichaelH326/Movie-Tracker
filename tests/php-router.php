<?php
// Router for PHP's built-in server in tests: does what web/api/.htaccess does on Apache.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$root = getenv('KINORA_DOCROOT') ?: __DIR__ . '/../web';
if (preg_match('#^/(film/[A-Za-z0-9]+|films|person/[a-z0-9-]+|genre/[a-z0-9-]+|poll/[A-Z0-9]+|list|match|puzzle)/?$#', $path, $m)) $path = "/api/open/{$m[1]}"; // web/.htaccess
if ($path === '/sitemap.xml') $path = '/api/open/sitemap';
$file = $root . $path;
if (str_starts_with($path, '/api/') && !is_file($file)) {
  $_GET['route'] = substr($path, 5);
  require $root . '/api/index.php';
  return true;
}
if (str_starts_with($path, '/api/') && is_file($file) && str_ends_with($file, '.php')) { require $file; return true; }
return false; // static files as usual
