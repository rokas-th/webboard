#!/usr/bin/env bash
set -euo pipefail

PACKAGE=${1:?usage: snap-smoke.sh <file.snap> <version> <screenshot folder>}
VERSION=${2:?usage: snap-smoke.sh <file.snap> <version> <screenshot folder>}
SCREENS=${3:?usage: snap-smoke.sh <file.snap> <version> <screenshot folder>}
BUS_NAME=org.rokass.webboard.SingleInstance
CONNECTED=(desktop desktop-legacy gnome-46-2404 gpu-2404 gsettings network opengl wayland x11)
NEEDED="org\\.rokass\\.webboard\\.SingleInstance|org\\.freedesktop\\.portal|\\.X11-unix|wayland-|/dev/dri|family=\"inet"
SERVICE=org.rokass.webboard
SECRETS=$HOME/snap/webboard/common/secrets/webboard.keyring
PORTALS=$HOME/.config/xdg-desktop-portal/portals.conf
LOG=$(mktemp)
PORTAL_LOG=$(mktemp)
KEYRING_LOG=$(mktemp)
APP=
PORTAL=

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
    echo "== the portal wrote"
    cat "$PORTAL_LOG"
    echo "== the keyring wrote"
    cat "$KEYRING_LOG"
    echo "== owners on the session bus"
    busctl --user list --no-pager
    echo "== journal, last 150 lines"
    sudo journalctl --no-pager -n 150
  fi
  [[ -z $APP ]] || kill "$APP" 2>/dev/null || echo "process $APP had ended before the end of the check"
  [[ -z $PORTAL ]] || kill "$PORTAL" 2>/dev/null || echo "the portal, process $PORTAL, had ended before the end of the check"
  rm -f "$LOG" "$PORTAL_LOG" "$KEYRING_LOG"
  exit "$code"
}
trap finish EXIT

alive() {
  [[ -d /proc/$APP && $(cat "/proc/$APP/comm") == webboard ]] || fail "the app, process $APP, ended by itself"
}

bus_owner() {
  busctl --user call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus GetConnectionUnixProcessID s "$1" 2>&1
}

start_portal() {
  if [[ -n $PORTAL ]]; then
    kill "$PORTAL" || fail "the portal, process $PORTAL, had ended by itself"
    wait "$PORTAL" || echo "the portal before it, process $PORTAL, ended with exit code $?"
  fi
  mkdir -p "$(dirname "$PORTALS")"
  printf '[preferred]\ndefault=none\norg.freedesktop.impl.portal.Secret=%s\n' "$1" >"$PORTALS"
  /usr/libexec/xdg-desktop-portal --verbose --replace >>"$PORTAL_LOG" 2>&1 &
  PORTAL=$!
  for _ in {1..30}; do
    [[ $(bus_owner org.freedesktop.portal.Desktop) != "u $PORTAL" ]] || break
    sleep 1
  done
  [[ $(bus_owner org.freedesktop.portal.Desktop) == "u $PORTAL" ]] || fail "the portal, process $PORTAL, does not own its name after 30 s: $(bus_owner org.freedesktop.portal.Desktop)"
  echo "the portal is process $PORTAL, its secret backend is $1"
}

probe_secret() {
  PROBE_CODE=0
  PROBE_SAID=$(timeout 90 snap run webboard --probe-secret-store 2>&1) || PROBE_CODE=$?
  echo "$PROBE_SAID"
  echo "the probe ended with exit code $PROBE_CODE"
}

in_secret_service() {
  secret-tool search --all service "$1" 2>&1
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
if grep -F password-manager-service <<<"$CONNECTIONS"; then fail "the snap still asks for password-manager-service"; fi
if grep -w manual <<<"$CONNECTIONS"; then fail "a connection was made by hand, so this run does not show what a user gets"; fi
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

echo "== the secret store: a keyring, but no secret portal"
openssl rand -hex 16 | tr -d '\n' | gnome-keyring-daemon --unlock --components=secrets >"$KEYRING_LOG" 2>&1
for _ in {1..30}; do
  [[ $(bus_owner org.freedesktop.secrets) != "u "* ]] || break
  sleep 1
done
[[ $(bus_owner org.freedesktop.secrets) == "u "* ]] || fail "no keyring owns org.freedesktop.secrets after 30 s: $(bus_owner org.freedesktop.secrets)"
printf 'known' | secret-tool store --label=smoke service webboard-smoke
[[ $(secret-tool lookup service webboard-smoke) == known ]] || fail "the host's keyring does not return what it was given"
[[ -n $(in_secret_service webboard-smoke) ]] || fail "the search does not find a known entry, so an empty result would prove nothing"
secret-tool clear service webboard-smoke
sleep 1
PROBED=$(date +%s)
start_portal none
probe_secret
[[ $PROBE_CODE -eq 1 ]] || fail "without a secret portal the probe has to end with exit code 1"
grep -F 'secret-store: keychain.unavailable: This desktop offers no secret portal' <<<"$PROBE_SAID" >/dev/null || fail "without a secret portal the probe does not say so"
[[ ! -e $SECRETS ]] || fail "$SECRETS was written without a key from the portal"
[[ -z $(in_secret_service "$SERVICE") ]] || fail "the snap fell back to the Secret Service"
echo "without the portal nothing is kept, although a keyring is running and unlocked"

echo "== the secret store: through the portal"
start_portal gnome-keyring
probe_secret
[[ $PROBE_CODE -eq 0 ]] || fail "the installed snap cannot keep a secret through the portal"
grep -Fx 'secret-store: the secret portal kept, returned and removed a probe entry' <<<"$PROBE_SAID" >/dev/null || fail "the probe did not report the round trip"
ls -l "$SECRETS"
[[ $(stat -c '%a' "$SECRETS") == 600 ]] || fail "$SECRETS can be read by others"
[[ $(head -c 12 "$SECRETS") == GnomeKeyring ]] || fail "$SECRETS is not a keyring file"
KEY_SIZE=$(secret-tool lookup app_id snap.webboard | wc -c) || fail "the keyring holds no key for snap.webboard, so the portal did not see the app as this snap"
[[ $KEY_SIZE -eq 64 ]] || fail "the key for snap.webboard has $KEY_SIZE bytes, not 64"
KEY=$(secret-tool lookup app_id snap.webboard | sha256sum)
probe_secret
[[ $PROBE_CODE -eq 0 ]] || fail "the second probe failed on the file of the first"
[[ $(secret-tool lookup app_id snap.webboard | sha256sum) == "$KEY" ]] || fail "the second start got another key than the first"
[[ -z $(in_secret_service "$SERVICE") ]] || fail "the snap wrote to the Secret Service"
sleep 2
SECRET_DENIED=$(denials "$PROBED")
echo "denials since the first probe: ${SECRET_DENIED:-none}"
if grep -E "$NEEDED|org\\.freedesktop\\.(secrets|Secret)" <<<"$SECRET_DENIED"; then fail "the sandbox refused something the secret store needs, or the snap tried the Secret Service"; fi
echo "the snap keeps its secrets through the portal, with the key the keyring holds for snap.webboard"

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
sudo snap remove --purge webboard
if snap list webboard; then fail "webboard is still installed"; fi
[[ ! -e $HOME/snap/webboard ]] || fail "$HOME/snap/webboard is still there after the removal"
echo "snap-smoke: ok"
