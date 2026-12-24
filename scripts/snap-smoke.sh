#!/usr/bin/env bash
set -euo pipefail

PACKAGE=${1:?usage: snap-smoke.sh <file.snap> <version> <screenshot folder>}
VERSION=${2:?usage: snap-smoke.sh <file.snap> <version> <screenshot folder>}
SCREENS=${3:?usage: snap-smoke.sh <file.snap> <version> <screenshot folder>}
BUS_NAME=org.rokass.webboard.SingleInstance
CONNECTED=(desktop desktop-legacy gnome-46-2404 gpu-2404 gsettings network opengl wayland x11)
NEEDED="org\\.rokass\\.webboard\\.SingleInstance|org\\.freedesktop\\.portal|\\.X11-unix|wayland-|/dev/dri|family=\"inet"
LOG=$(mktemp)
APP=

fail() {
  echo "snap-smoke: $*" >&2
  exit 1
}

denials() {
  sudo journalctl --no-pager --output=cat --since "@$1" | grep 'apparmor="DENIED"' | grep -F 'snap.webboard.' | sort -u || [[ ${PIPESTATUS[0]} -eq 0 ]]
}

finish() {
  local code=$?
  if [[ $code -ne 0 ]]; then
    echo "== the app wrote"
    cat "$LOG"
    echo "== journal, last 150 lines"
    sudo journalctl --no-pager -n 150
  fi
  [[ -z $APP ]] || kill "$APP" 2>/dev/null || echo "process $APP had ended before the end of the check"
  rm -f "$LOG"
  exit "$code"
}
trap finish EXIT

alive() {
  [[ -d /proc/$APP && $(cat "/proc/$APP/comm") == webboard ]] || fail "the app, process $APP, ended by itself"
}

[[ -n ${DISPLAY:-} ]] || fail "no display: run this under xvfb-run"
[[ -S ${XDG_RUNTIME_DIR:-}/bus ]] || fail "no user session bus in ${XDG_RUNTIME_DIR:-an unset XDG_RUNTIME_DIR}"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
mkdir -p "$SCREENS"
sudo sysctl -w kernel.printk_ratelimit=0

echo "== install"
sudo snap install --dangerous "$PACKAGE"
snap list webboard
[[ $(snap list webboard | awk 'NR == 2 { print $2 }') == "$VERSION" ]] || fail "the installed version is not $VERSION"

echo "== connections"
CONNECTIONS=$(snap connections webboard)
echo "$CONNECTIONS"
for plug in "${CONNECTED[@]}"; do
  awk -v plug="webboard:$plug" '$2 == plug && $3 != "-" { found = 1 } END { exit !found }' <<<"$CONNECTIONS" || fail "the plug $plug is not connected"
done
awk '$2 == "webboard:password-manager-service" && $3 == "-" { found = 1 } END { exit !found }' <<<"$CONNECTIONS" || fail "password-manager-service is connected without the user, unlike the runbook says"
grep -qE 'webboard:single-instance' <<<"$CONNECTIONS" || fail "the slot single-instance is missing"

echo "== the program has no updater"
BIN=/snap/webboard/current/usr/bin/webboard
grep -aqF 'wss://webboard.rokass.org' "$BIN" || fail "$BIN does not name the sync server, so this search proves nothing"
if grep -aqF 'releases/latest.json' "$BIN"; then fail "$BIN names the update address"; fi
echo "$BIN names the sync server and not the update address"

echo "== a denial provoked on purpose is seen"
PROBE=$(date +%s)
sleep 1
if snap run --shell webboard -c 'cat /var/log/dpkg.log' >/dev/null; then fail "the sandbox let the snap read /var/log/dpkg.log"; fi
sleep 2
PROVOKED=$(denials "$PROBE")
grep -F '/var/log/dpkg.log' <<<"$PROVOKED" || fail "the provoked denial is not in the journal, so an empty list would prove nothing"

echo "== start"
sleep 1
STARTED=$(date +%s)
snap run webboard >"$LOG" 2>&1 &
APP=$!
sleep 30
mapfile -t RUNNING < <(pgrep -x webboard)
[[ ${#RUNNING[@]} -eq 1 ]] || fail "expected one webboard process 30 s after the start, found ${#RUNNING[@]}: ${RUNNING[*]}"
APP=${RUNNING[0]}
alive
echo "process $APP is alive, confined as $(cat "/proc/$APP/attr/current")"
[[ $(cat "/proc/$APP/attr/current") == "snap.webboard.webboard (enforce)" ]] || fail "process $APP is not confined"

WINDOWS=$(xdotool search --onlyvisible --name '^WebBoard$') || fail "no visible window named WebBoard"
WINDOW=${WINDOWS%%$'\n'*}
import -window root "$SCREENS/screen.png"
import -window "$WINDOW" "$SCREENS/window.png"
COLOURS=$(identify -format '%k' "$SCREENS/window.png")
echo "window $WINDOW, $(identify -format '%wx%h' "$SCREENS/window.png"), $COLOURS colours"
[[ $COLOURS -ge 10 ]] || fail "the window is blank: $COLOURS colours"

DATA=$HOME/snap/webboard/current/.local/share/org.rokass.webboard
find "$HOME/snap/webboard" -name device.json
[[ -f $DATA/device.json ]] || fail "$DATA/device.json does not exist: the page did not start, or the snap keeps its data somewhere else than the runbook says"
echo "the data is in $DATA"

echo "== second start"
busctl --user list --no-pager | grep -F "$BUS_NAME" || fail "nobody owns $BUS_NAME, so the single-instance guard is off"
SECOND=0
timeout 20 snap run webboard || SECOND=$?
[[ $SECOND -eq 0 ]] || fail "the second start ended with exit code $SECOND (124 means it was still running after 20 s)"
mapfile -t RUNNING < <(pgrep -x webboard)
[[ ${#RUNNING[@]} -eq 1 && ${RUNNING[0]} == "$APP" ]] || fail "expected only process $APP after the second start, found: ${RUNNING[*]}"
echo "the second start handed over to process $APP"

while (($(date +%s) - STARTED < 60)); do
  alive
  sleep 1
done
alive
echo "process $APP is still alive 60 s after its start"

echo "== the app wrote"
cat "$LOG"

echo "== AppArmor denials since the start"
DENIED=$(denials "$STARTED")
echo "${DENIED:-none}"
if grep -E "$NEEDED" <<<"$DENIED"; then fail "the sandbox refused something the app needs, see the lines above"; fi
[[ -z $DENIED ]] || echo "::warning::the snap had $(wc -l <<<"$DENIED") AppArmor denials outside the interfaces it needs, listed in the log"

echo "== stop and remove"
kill "$APP"
for _ in {1..30}; do
  [[ -d /proc/$APP ]] || break
  sleep 1
done
[[ ! -d /proc/$APP ]] || fail "process $APP is still running 30 s after it was stopped"
APP=
sudo snap connect webboard:password-manager-service
snap connections webboard | grep -F password-manager-service
sudo snap remove --purge webboard
if snap list webboard; then fail "webboard is still installed"; fi
[[ ! -e $HOME/snap/webboard ]] || fail "$HOME/snap/webboard is still there after the removal"
echo "snap-smoke: ok"
