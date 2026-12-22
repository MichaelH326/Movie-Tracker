#!/usr/bin/env bash
# Uploads dist/site to the web host over FTP and doesn't stop until every file there is the one that was built.
# Used by the deploy workflow (.github/workflows/deploy-site.yml).
#   FTP_USERNAME=… FTP_PASSWORD=… REMOTE_DIR=/kinora.xo.je/htdocs SITE=http://kinora.xo.je bash scripts/upload-site.sh
#
# FTP uploads to free hosts sometimes end as empty files when a connection drops, without any error. So after the
# upload, every file is checked, two ways:
#   - downloaded back over FTP and compared byte for byte. This is the only way to see the PHP files and .htaccess:
#     over the web, a PHP file shows its output, and an empty one is a normal-looking empty page.
#   - scripts and stylesheets are also fetched from the live site and compared by size, as visitors get them.
# Whatever doesn't match is sent again, one file at a time.
set -uo pipefail
: "${FTP_USERNAME:?}" "${FTP_PASSWORD:?}" "${REMOTE_DIR:?}" "${SITE:?}"
FTP_HOST=${FTP_HOST:-ftpupload.net}
BUILT=dist/site
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

(cd "$BUILT" && find . -type f | sed 's|^\./||' | sort) > "$WORK/files"
total=$(wc -l < "$WORK/files")
[ "$total" -gt 0 ] || { echo "::error::$BUILT is empty; build the site first."; exit 1; }

upload() {
  lftp -c "set ftp:ssl-allow no; set cache:enable no; set xfer:use-temp-file yes; set net:max-retries 4; set net:timeout 40; set net:reconnect-interval-base 5;
    open -u \"$FTP_USERNAME\",\"$FTP_PASSWORD\" ftp://$FTP_HOST;
    mirror --reverse --verbose --no-perms --parallel=2 $BUILT $REMOTE_DIR"
}

verify() {
  : > "$WORK/mismatch"
  rm -rf "$WORK/stored"; mkdir "$WORK/stored"
  # One curl for all files, so they share a connection. A file that can't be read back counts as a mismatch below.
  while read -r f; do
    printf 'url = "ftp://%s%s/%s"\noutput = "%s/stored/%s"\n' "$FTP_HOST" "$REMOTE_DIR" "$f" "$WORK" "$f"
  done < "$WORK/files" > "$WORK/downloads"
  curl -sS --retry 2 --connect-timeout 30 --speed-time 40 --speed-limit 1 --create-dirs \
    --user "$FTP_USERNAME:$FTP_PASSWORD" -K "$WORK/downloads" || true

  local f want got
  while read -r f; do
    want=$(wc -c < "$BUILT/$f")
    if ! cmp -s "$BUILT/$f" "$WORK/stored/$f"; then
      if [ -f "$WORK/stored/$f" ]; then got="$(wc -c < "$WORK/stored/$f") bytes, different contents"; else got="missing or unreadable"; fi
      echo "  mismatch: $f (built $want bytes, on the server: $got)"; echo "$f" >> "$WORK/mismatch"
      continue
    fi
    case $f in *.js|*.css)
      got=$(curl -sS -m 30 -A 'Mozilla/5.0 Chrome/130' "$SITE/$f?verify=$RANDOM$RANDOM" | wc -c)
      if [ "$want" != "$got" ]; then echo "  mismatch: $f (built $want bytes, live $got)"; echo "$f" >> "$WORK/mismatch"; fi
    esac
  done < "$WORK/files"
  [ ! -s "$WORK/mismatch" ]
}

# curl is a different client and connection pattern from lftp's parallel mirror, which sometimes leaves the same
# small file empty every time.
resend() {
  local f
  while read -r f; do
    echo "  re-sending $f"
    curl -sS --retry 3 --retry-delay 3 -m 120 --ftp-create-dirs -T "$BUILT/$f" \
      --user "$FTP_USERNAME:$FTP_PASSWORD" "ftp://$FTP_HOST$REMOTE_DIR/$f" || echo "  curl couldn't send $f"
  done < "$WORK/mismatch"
}

echo "== upload"
upload || echo "lftp reported an error; checking what arrived"
sleep 5
for attempt in 1 2 3 4 5; do
  if verify; then echo "All $total files on the server match the build."; exit 0; fi
  echo "== re-send, round $attempt"
  resend
  sleep $((attempt * 4))
done
if verify; then echo "All $total files on the server match the build."; exit 0; fi
echo "::error::Some files still don't match after five rounds of re-sending (see the mismatches above)."
exit 1
