<?php
// Who is asking: checks the token that Firebase gives someone who signed in (web/js/account.js). Firebase only does the
// signing in; their library is in this database (sync.php). server/account.mjs does the same for the Node server.
// The rules are Firebase's own for checking tokens without its SDK: signed with one of Google's current keys, meant for
// this project, and still valid.
declare(strict_types=1);

const FIREBASE_PROJECT = 'kinora-a34a9'; // as in web/js/firebase-config.js
const FIREBASE_KEYS = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const CLOCK_SLACK = 300; // this host's clock may be a little off

/** The account id in a valid token. Anything else ends the request: 401 "token", or 503 "keys" if it can't be checked. */
function account_id(string $token): string {
  $no = fn() => send(401, ['error' => 'token']);
  $parts = explode('.', $token);
  if (count($parts) !== 3 || strlen($token) > 8192) $no();
  $part = fn(string $s): string => (string)base64_decode(strtr($s, '-_', '+/'), true);
  $head = json_decode($part($parts[0]), true);
  $claims = json_decode($part($parts[1]), true);
  if (!is_array($head) || !is_array($claims) || ($head['alg'] ?? '') !== 'RS256' || !is_string($head['kid'] ?? null)) $no();

  $now = time();
  $uid = $claims['sub'] ?? null;
  if (($claims['aud'] ?? '') !== FIREBASE_PROJECT || ($claims['iss'] ?? '') !== 'https://securetoken.google.com/' . FIREBASE_PROJECT
    || !is_string($uid) || $uid === '' || strlen($uid) > 128
    || !is_int($claims['exp'] ?? null) || $claims['exp'] < $now - CLOCK_SLACK
    || !is_int($claims['iat'] ?? null) || $claims['iat'] > $now + CLOCK_SLACK) $no();

  $keys = firebase_keys(false);
  // Google changes its keys every so often: one we haven't seen may be new.
  if (!isset($keys[$head['kid']])) $keys = firebase_keys(true);
  $cert = $keys[$head['kid']] ?? null;
  if (!is_string($cert) || openssl_verify("$parts[0].$parts[1]", $part($parts[2]), $cert, OPENSSL_ALGO_SHA256) !== 1) $no();
  return $uid;
}

/** Google's public keys, kept in the database so most requests don't wait for Google. */
function firebase_keys(bool $renew): array {
  $file = config()['firebase_keys'] ?? null; // tests bring their own
  if ($file) return (array)json_decode((string)file_get_contents($file), true);

  db()->query('CREATE TABLE IF NOT EXISTS account_keys (id TINYINT NOT NULL PRIMARY KEY, data TEXT NOT NULL, fetched INT UNSIGNED NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
  $row = q1('SELECT data, fetched FROM account_keys WHERE id = 1');
  $age = $row ? time() - (int)$row['fetched'] : PHP_INT_MAX;
  // Made-up key names in bad tokens shouldn't make this server ask Google over and over.
  if ($row && $age < ($renew ? 60 : 6 * 3600)) return (array)json_decode($row['data'], true);

  $c = curl_init(FIREBASE_KEYS);
  curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 8, CURLOPT_CONNECTTIMEOUT => 5]);
  $text = curl_exec($c);
  $keys = curl_getinfo($c, CURLINFO_RESPONSE_CODE) === 200 ? json_decode((string)$text, true) : null;
  if (!is_array($keys) || !$keys) {
    if ($row && $age < 3 * 86400) return (array)json_decode($row['data'], true); // keys outlive their list by days
    send(503, ['error' => 'keys']);
  }
  sync_write('REPLACE INTO account_keys (id, data, fetched) VALUES (1, ?, ?)', [json_encode($keys), time()]);
  return $keys;
}
