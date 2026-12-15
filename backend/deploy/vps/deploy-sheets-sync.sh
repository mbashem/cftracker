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

# Preflight against a copy of SQLite before pausing the current schedule.
compose run --rm -T worker check-release
cat > "$release/cftracker-sheets-sync.timer" <<EOF
[Unit]
Description=Run CFTracker Sheets sync every $interval hours

[Timer]
OnCalendar=*-*-* 00/$interval:00:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
EOF

previous=$(readlink "$root/current" || true)
timer_was_active=false
units_changed=false
live_state_in_use=false
for unit in cftracker-sheets-sync.service cftracker-sheets-sync.timer; do
    if [[ -f /etc/systemd/system/$unit ]]; then
        cp "/etc/systemd/system/$unit" "$release/previous-$unit"
    fi
done

recover_on_error() {
    trap - ERR
    # Attempt all recovery steps even if one systemd or file operation fails.
    set +e
    if $live_state_in_use; then
        # Writes or a SQLite migration may have landed. Retain their compatible worker and map.
        echo "The candidate remains selected at $release. Inspect the failure before retrying." >&2
    elif $units_changed; then
        for unit in cftracker-sheets-sync.service cftracker-sheets-sync.timer; do
            if [[ -f $release/previous-$unit ]]; then
                install -m 644 "$release/previous-$unit" "/etc/systemd/system/$unit"
            else
                rm -f -- "/etc/systemd/system/$unit"
            fi
        done
        if [[ -n $previous ]]; then
            ln -sfn "$previous" "$root/.current-new"
            mv -Tf "$root/.current-new" "$root/current"
        else
            rm -f -- "$root/current"
        fi
        systemctl daemon-reload || echo 'Could not reload the restored Sheets sync units.' >&2
    fi
    if $timer_was_active; then
        systemctl start cftracker-sheets-sync.timer || echo 'Could not restart the Sheets sync timer.' >&2
    fi
    exit 1
}
trap recover_on_error ERR

if systemctl is-active --quiet cftracker-sheets-sync.timer; then
    timer_was_active=true
    systemctl stop cftracker-sheets-sync.timer
fi
if [[ -n $previous ]]; then
    worker_status=$(systemctl show -p ActiveState --value cftracker-sheets-sync.service)
    case $worker_status in
        active|activating|deactivating|reloading)
            echo 'Wait for the existing Sheets sync service to finish before updating.' >&2
            recover_on_error ;;
    esac
fi

units_changed=true
install -m 644 "$source_dir/cftracker-sheets-sync.service" /etc/systemd/system/cftracker-sheets-sync.service
install -m 644 "$release/cftracker-sheets-sync.timer" /etc/systemd/system/cftracker-sheets-sync.timer
ln -sfn "$release" "$root/.current-new"
mv -Tf "$root/.current-new" "$root/current"
systemctl daemon-reload

# Select the candidate before it can migrate the shared map or write to Sheets.
live_state_in_use=true
compose run --rm -T worker run
compose run --rm -T worker verify
systemctl enable --now cftracker-sheets-sync.timer
trap - ERR
systemctl list-timers cftracker-sheets-sync.timer
