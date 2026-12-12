#!/usr/bin/env bash
# Run on the VPS from a checkout or a copy of this directory and its sheets-sync files.
set -Eeuo pipefail
umask 077

if [[ ${1:-} == --help ]]; then
    echo 'Usage: sudo bash deploy-sheets-sync.sh [4|6]'
    echo 'Installs an independent Google Sheets sync release and timer. Default interval: 6 hours.'
    exit 0
fi

interval=${1:-6}
if [[ $# -gt 1 || ($interval != 4 && $interval != 6) || $EUID != 0 ]]; then
    echo 'Run as root with an interval of 4 or 6 hours.' >&2
    exit 2
fi

source_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/sheets-sync" && pwd)
install -d -m 700 /opt/cftracker-sheets-sync /opt/cftracker-sheets-sync/releases
install -d -m 700 /var/lib/cftracker-sheets-sync
root=/opt/cftracker-sheets-sync
exec 9>"$root/deploy.lock"
flock -n 9
for file in /etc/cftracker/sheets-sync.env /etc/cftracker/sheets-sync-google.json; do
    if [[ ! -s $file || $(stat -c '%u:%a' "$file") != 0:600 ]]; then
        echo "Expected a nonempty root-owned file with mode 600 at $file" >&2
        exit 1
    fi
done

release=$(mktemp -d "$root/releases/release.XXXXXXXX")
export SHEETS_SYNC_RELEASE=${release##*/}
install -m 600 "$source_dir"/{compose.yml,Dockerfile} "$source_dir"/*.py "$release/"
printf 'SHEETS_SYNC_RELEASE=%s\n' "$SHEETS_SYNC_RELEASE" > "$release/release.env"
compose() { docker compose --project-directory "$release" "$@"; }
compose config --quiet
compose build worker

# The worker's own lock protects SQLite from scheduled and manual runs during rollout.
previous=$(readlink "$root/current" || true)
timer_was_active=false
if systemctl is-active --quiet cftracker-sheets-sync.timer; then
    timer_was_active=true
    systemctl stop cftracker-sheets-sync.timer
fi
restore_on_error() {
    if [[ -n $previous ]]; then
        ln -sfn "$previous" "$root/.current-new"
        mv -Tf "$root/.current-new" "$root/current"
    fi
    if $timer_was_active; then
        systemctl start cftracker-sheets-sync.timer || true
    fi
}
trap restore_on_error ERR
# Run the new release against the shared state before switching the timer to it.
compose run --rm -T worker run
compose run --rm -T worker verify

install -m 644 "$source_dir/cftracker-sheets-sync.service" /etc/systemd/system/cftracker-sheets-sync.service
cat > "$release/cftracker-sheets-sync.timer" <<EOF
[Unit]
Description=Run CFTracker Sheets sync every $interval hours

[Timer]
OnCalendar=*-*-* 00/$interval:00:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
EOF
install -m 644 "$release/cftracker-sheets-sync.timer" /etc/systemd/system/cftracker-sheets-sync.timer
ln -sfn "$release" "$root/.current-new"
mv -Tf "$root/.current-new" "$root/current"
systemctl daemon-reload
systemctl enable --now cftracker-sheets-sync.timer
trap - ERR
systemctl list-timers cftracker-sheets-sync.timer
