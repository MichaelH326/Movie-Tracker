#!/usr/bin/env bash
# Uploads dist/site to the web host over FTP without visitors ever getting a half-arrived version.
# Used by the deploy workflow (.github/workflows/deploy-site.yml).
#   FTP_USERNAME=… FTP_PASSWORD=… REMOTE_DIR=/kinora.xo.je/htdocs SITE=http://kinora.xo.je bash scripts/upload-site.sh
#
# FTP uploads to free hosts sometimes end as empty files when a connection drops, without any error. So:
#   1. Everything except index.html and sw.js goes up first. Each build's scripts live in a new folder, so visitors
#      stay on the previous version meanwhile.
#   2. Every file is checked by its size in the server's own listing. That is the only way to see the PHP files: over
#      the web an empty one is a normal-looking empty page. Scripts and stylesheets are also fetched from the live
#      site, as visitors get them. Whatever doesn't match is sent again. Images and fonts wait: the app works
#      without them, so they mustn't keep a working version from going out.
#   3. Only then do index.html and sw.js, which switch visitors to the new version, go up and get the same check.
#   4. Images and fonts are checked last. One that still isn't right gives a warning, not a failure. The host
#      recompresses PNGs, so a PNG only has to be there and not be empty.
# If step 2 never succeeds the run fails and the previous version stays up.
set -uo pipefail
: "${FTP_USERNAME:?}" "${FTP_PASSWORD:?}" "${REMOTE_DIR:?}" "${SITE:?}"
FTP_HOST=${FTP_HOST:-ftpupload.net}
BUILT=dist/site
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

(cd "$BUILT" && find . -type f | sed 's|^\./||' | sort) > "$WORK/all"
grep -vxE 'index\.html|sw\.js|.*\.(png|svg|woff2?)' "$WORK/all" > "$WORK/first"
grep -E '\.(png|svg|woff2?)$' "$WORK/all" > "$WORK/extras"
grep -xE 'index\.html|sw\.js' "$WORK/all" > "$WORK/last"
[ -s "$WORK/first" ] && [ -s "$WORK/last" ] || { echo "::error::$BUILT is incomplete; build the site first."; exit 1; }

# ftp <seconds> <lftp commands>
ftp() {
  timeout "$1" lftp -c "set ftp:ssl-allow no; set cache:enable no; set xfer:use-temp-file yes; set net:max-retries 4; set net:timeout 40; set net:reconnect-interval-base 5;
    set ftp:list-options -a; open -u \"$FTP_USERNAME\",\"$FTP_PASSWORD\" ftp://$FTP_HOST; $2"
}

# Writes "<path> <size>" for the files on the server, for the folders that hold the files in list $1.
list_server() {
  local d cmds=""
  while read -r d; do
    cmds="$cmds echo \"DIR $d\"; cls -la \"$REMOTE_DIR/$d/\";"
  done < <(while read -r f; do dirname "$f"; done < "$1" | sort -u)
  ftp 120 "$cmds" | awk '
    $1 == "DIR" { dir = ($2 == "." ? "" : $2 "/"); next }
    { n = $NF; sub(/.*\//, "", n)
      for (i = 2; i < NF; i++) if ($i ~ /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/) { print dir n, $(i-1); break } }' > "$WORK/server"
}

# verify <list>: leaves the files that aren't right in $WORK/mismatch.
verify() {
  local f want got
  : > "$WORK/mismatch"
  list_server "$1"
  while read -r f; do
    want=$(wc -c < "$BUILT/$f")
    got=$(awk -v f="$f" '$1 == f { print $2 }' "$WORK/server")
    # Some FTP servers never list dotfiles; the API check after the deploy covers .htaccess.
    if [ -z "$got" ] && [[ $(basename "$f") == .* ]]; then echo "  not listed by the server, so not checked: $f"; got=$want; fi
    if [[ $f == *.png && ${got:-0} -gt 0 ]]; then got=$want; fi
    if [ "$want" != "$got" ]; then
      echo "  mismatch: $f (built $want bytes, on the server: ${got:-missing})"; echo "$f" >> "$WORK/mismatch"; continue
    fi
    case $f in *.js|*.css)
      got=$(curl -sS -m 30 -A 'Mozilla/5.0 Chrome/130' "$SITE/$f?verify=$RANDOM$RANDOM" | wc -c)
      if [ "$want" != "$got" ]; then echo "  mismatch: $f (built $want bytes, live $got)"; echo "$f" >> "$WORK/mismatch"; fi
    esac
  done < "$1"
  [ ! -s "$WORK/mismatch" ]
}

# One file at a time with curl: a different client and connection pattern from lftp's parallel mirror, which
# sometimes leaves the same small file empty every time.
send() {
  local f
  while read -r f; do
    echo "  sending $f"
    curl -sS --retry 3 --retry-delay 3 -m 120 --ftp-create-dirs -T "$BUILT/$f" \
      --user "$FTP_USERNAME:$FTP_PASSWORD" "ftp://$FTP_HOST$REMOTE_DIR/$f" || echo "  curl couldn't send $f"
  done < "$1"
}

# settle <list> <rounds>: check, and re-send what didn't arrive. Later rounds check only what was sent again.
settle() {
  local attempt
  cp "$1" "$WORK/check"
  for attempt in $(seq "$2"); do
    verify "$WORK/check" && return 0
    echo "== re-send, round $attempt"
    cp "$WORK/mismatch" "$WORK/check"
    send "$WORK/check"
    sleep $((attempt * 4))
  done
  verify "$WORK/check"
}

echo "== upload"
ftp 300 "mirror --reverse --verbose --no-perms --parallel=2 --exclude ^index\\.html\$ --exclude ^sw\\.js\$ $BUILT $REMOTE_DIR" ||
  echo "lftp reported an error; checking what arrived"
sleep 5
if ! settle "$WORK/first" 5; then
  echo "::error::Some files still don't match after five rounds of re-sending (see the mismatches above). Visitors stay on the previous version."
  exit 1
fi
echo "== switch visitors to the new version"
send "$WORK/last"
if ! settle "$WORK/last" 5; then echo "::error::index.html or sw.js didn't arrive correctly after five rounds of re-sending."; exit 1; fi
echo "The new version is live."
if settle "$WORK/extras" 2; then echo "All $(wc -l < "$WORK/all") files arrived."
else echo "::warning::These images or fonts didn't arrive correctly: $(paste -sd ' ' "$WORK/mismatch")"; fi
exit 0
