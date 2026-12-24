#!/usr/bin/env bash
# Uploads dist/site to the web host over FTP without visitors ever getting a half-arrived version.
# Used by the deploy workflow (.github/workflows/deploy-site.yml).
#   FTP_USERNAME=… FTP_PASSWORD=… REMOTE_DIR=/kinora.xo.je/htdocs SITE=http://kinora.xo.je bash scripts/upload-site.sh
#
# FTP uploads to free hosts sometimes end as empty files, without any error. So nothing visitors use is overwritten by an
# upload; files are swapped in only once they've been checked:
#   1. This build's scripts and stylesheet go to their own new folder, assets/<build>/.
#   2. Everything else goes to a waiting folder, api/staged/. (Under api/, so api/.htaccess keeps config.php private.)
#   3. Both are checked by file size in the server's own listing. That is the only way to see the PHP files: over the
#      web an empty one is a normal-looking empty page. Scripts and stylesheets are also fetched from the live site, as
#      visitors get them. Whatever doesn't match is sent again. If it never does, the run fails with nothing changed.
#   4. The waiting files are renamed into place, which takes no upload: the API first, index.html and sw.js, which switch
#      visitors to the new version, last. Then they are checked once more where they are, and one that isn't right goes
#      through the waiting folder again.
# The app works without images and fonts, so one that doesn't arrive gives a warning, and the one already on the server
# stays. The host recompresses PNGs, so a PNG only has to be there and not be empty.
set -uo pipefail
: "${FTP_USERNAME:?}" "${FTP_PASSWORD:?}" "${REMOTE_DIR:?}" "${SITE:?}"
FTP_HOST=${FTP_HOST:-ftpupload.net}
BUILT=dist/site
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

STAGED=api/staged
EXTRAS='\.(png|svg|webp|woff2?)$'
LAST='^(index\.html|sw\.js)$'
(cd "$BUILT" && find . -type f | sed 's|^\./||' | sort) > "$WORK/all"
grep -E '^assets/[^/]+/' "$WORK/all" > "$WORK/build"
grep -vE '^assets/[^/]+/' "$WORK/all" > "$WORK/rest"
grep -vE "$EXTRAS" "$WORK/rest" | grep -vE "$LAST" > "$WORK/server-files"
grep -E "$EXTRAS" "$WORK/rest" > "$WORK/extras"
grep -E "$LAST" "$WORK/rest" > "$WORK/last"
[ -s "$WORK/build" ] && [ -s "$WORK/server-files" ] && [ "$(wc -l < "$WORK/last")" = 2 ] || { echo "::error::$BUILT is incomplete; build the site first."; exit 1; }
# The waiting files, laid out as they go up.
while read -r f; do mkdir -p "$WORK/staged/$(dirname "$f")"; cp "$BUILT/$f" "$WORK/staged/$f"; done < "$WORK/rest"

# ftp <seconds> <lftp commands>
ftp() {
  timeout "$1" lftp -c "set ftp:ssl-allow no; set cache:enable no; set xfer:use-temp-file yes; set net:max-retries 4; set net:timeout 40; set net:reconnect-interval-base 5;
    set ftp:list-options -a; open -u \"$FTP_USERNAME\",\"$FTP_PASSWORD\" ftp://$FTP_HOST; $2"
}

# In the functions below, <list> is a file of paths and <where> the folder on the server they're in ("." or $STAGED).

# list_server <list> <where>: writes "<path> <size>" for the files in the folders that <list> needs. Fails if the server
# never finished the listing, which says nothing about the files.
list_server() {
  local d cmds="" attempt complete=1
  while read -r d; do
    cmds="$cmds echo \"DIR $d\"; cls -la \"$REMOTE_DIR/$2/$d/\";"
  done < <(while read -r f; do dirname "$f"; done < "$1" | sort -u)
  for attempt in 1 2 3; do
    ftp 45 "$cmds echo COMPLETE" > "$WORK/listing"
    grep -q '^COMPLETE' "$WORK/listing" && complete=0 && break
    echo "  the server's listing didn't finish (attempt $attempt)"
  done
  awk '
    $1 == "DIR" { dir = ($2 == "." ? "" : $2 "/"); next }
    { n = $NF; sub(/.*\//, "", n)
      for (i = 2; i < NF; i++) if ($i ~ /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/) { print dir n, $(i-1); break } }' "$WORK/listing" > "$WORK/server"
  return $complete
}

# verify <list> <where>: leaves the files that aren't right in $WORK/mismatch. Returns 1 if there are any, 2 if it couldn't check.
verify() {
  local f want got
  : > "$WORK/mismatch"
  list_server "$1" "$2" || return 2
  while read -r f; do
    want=$(wc -c < "$BUILT/$f")
    got=$(awk -v f="$f" '$1 == f { print $2 }' "$WORK/server")
    # Some FTP servers never list dotfiles; the API check after the deploy covers .htaccess.
    if [ -z "$got" ] && [[ $(basename "$f") == .* ]]; then echo "  not listed by the server, so not checked: $f"; got=$want; fi
    if [[ $f == *.png && ${got:-0} -gt 0 ]]; then got=$want; fi
    if [ "$want" != "$got" ]; then
      echo "  mismatch: $f (built $want bytes, on the server: ${got:-missing})"; echo "$f" >> "$WORK/mismatch"; continue
    fi
    case $2/$f in ./*.js|./*.css)
      got=$(curl -sS -m 30 -A 'Mozilla/5.0 Chrome/130' "$SITE/$f?verify=$RANDOM$RANDOM" | wc -c)
      if [ "$want" != "$got" ]; then echo "  mismatch: $f (built $want bytes, live $got)"; echo "$f" >> "$WORK/mismatch"; fi
    esac
  done < "$1"
  [ ! -s "$WORK/mismatch" ]
}

# send <list> <where>: one file at a time with curl, a different client and connection pattern from lftp's parallel
# mirror, which sometimes leaves the same small file empty every time.
send() {
  local f
  while read -r f; do
    echo "  sending $f"
    curl -sS --retry 3 --retry-delay 3 -m 60 --ftp-create-dirs -T "$BUILT/$f" \
      --user "$FTP_USERNAME:$FTP_PASSWORD" "ftp://$FTP_HOST$REMOTE_DIR/$2/$f" || echo "  curl couldn't send $f"
  done < "$1"
}

# settle <list> <where> <rounds>: check, and re-send what didn't arrive. Later rounds check only what was sent again.
# After a check that didn't work, it only checks again: sending over files that may be fine can empty them.
settle() {
  local attempt result
  cp "$1" "$WORK/check"
  for attempt in $(seq "$3"); do
    result=0; verify "$WORK/check" "$2" || result=$?
    [ "$result" = 0 ] && return 0
    if [ "$result" = 1 ]; then
      echo "== re-send, round $attempt"
      cp "$WORK/mismatch" "$WORK/check"
      send "$WORK/check" "$2"
    fi
    sleep $((attempt * 4))
  done
  verify "$WORK/check" "$2"
}

# swap_in <list>: renames waiting files into place, in one connection.
swap_in() {
  local f cmds=""
  while read -r f; do
    cmds="$cmds mkdir -p -f \"$REMOTE_DIR/$(dirname "$f")\"; mv \"$REMOTE_DIR/$STAGED/$f\" \"$REMOTE_DIR/$f\";"
  done < "$1"
  ftp 90 "set cmd:fail-exit no; $cmds" || echo "lftp reported an error; checking what is in place"
}

# settle_live <list> <rounds>: the same for files visitors are using, so what isn't right is sent to the waiting folder,
# checked there and swapped in.
settle_live() {
  local attempt result
  cp "$1" "$WORK/live"
  for attempt in $(seq "$2"); do
    result=0; verify "$WORK/live" . || result=$?
    [ "$result" = 0 ] && return 0
    if [ "$result" = 1 ]; then
      echo "== replace, round $attempt"
      cp "$WORK/mismatch" "$WORK/live"
      send "$WORK/live" "$STAGED"
      settle "$WORK/live" "$STAGED" 3 && swap_in "$WORK/live"
    fi
    sleep $((attempt * 4))
  done
  verify "$WORK/live" .
}

nothing_changed() { echo "::error::Some files never arrived correctly (see the mismatches above). Nothing on the live site was changed."; exit 1; }

BUILD_DIR=$(head -1 "$WORK/build" | cut -d/ -f1,2)
echo "== upload"
ftp 240 "mirror --reverse --verbose --no-perms --parallel=2 $BUILT/$BUILD_DIR $REMOTE_DIR/$BUILD_DIR;
  mirror --reverse --verbose --no-perms --parallel=2 $WORK/staged $REMOTE_DIR/$STAGED" ||
  echo "lftp reported an error; checking what arrived"
sleep 5
settle "$WORK/build" . 5 || nothing_changed
settle "$WORK/server-files" "$STAGED" 5 || nothing_changed
settle "$WORK/last" "$STAGED" 5 || nothing_changed
settle "$WORK/extras" "$STAGED" 2 || {
  echo "::warning::These images or fonts didn't arrive, so the live site keeps the ones it has: $(paste -sd ' ' "$WORK/mismatch")"
  grep -vxFf "$WORK/mismatch" "$WORK/extras" > "$WORK/arrived"; mv "$WORK/arrived" "$WORK/extras"
}

echo "== switch the live site to the new version"
cat "$WORK/server-files" "$WORK/extras" "$WORK/last" > "$WORK/swap"
swap_in "$WORK/swap"
cat "$WORK/server-files" "$WORK/last" > "$WORK/essential"
settle_live "$WORK/essential" 5 || {
  if [ -s "$WORK/mismatch" ]; then echo "::error::Some files on the live site aren't right after five tries (see the mismatches above)."
  else echo "::error::The new version was switched on, but the server never finished listing its files, so they couldn't be checked."; fi
  exit 1
}
echo "The new version is live."
[ ! -s "$WORK/extras" ] || settle_live "$WORK/extras" 1 || echo "::warning::These images or fonts aren't right on the live site, or couldn't be checked: $(paste -sd ' ' "$WORK/mismatch")"
exit 0
