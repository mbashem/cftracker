#!/usr/bin/env bash
# Run this from the operator machine to update the Sheets worker on an existing VPS.
# Stop on command failures, undefined variables, or a failure anywhere in a pipeline.
set -Eeuo pipefail
umask 077

# Allow help and argument errors to exit before packaging files or contacting the VPS.
if [[ ${1:-} == --help || ${1:-} == -h ]]; then
    echo 'Usage: bash backend/deploy/vps/update-sheets-sync.sh SSH_TARGET [4|6]'
    echo 'Deploys the local Sheets worker to a configured VPS. Omit the interval to keep the installed schedule.'
    exit 0
fi

if [[ $# -lt 1 || $# -gt 2 ]]; then
    echo 'Supply SSH_TARGET and optionally a 4- or 6-hour interval. See --help.' >&2
    exit 2
fi
ssh_target=$1
# The VPS resolves this default from its installed timer so updates preserve the schedule.
interval=${2-keep}

# Accept a host or SSH alias as data. Keep SSH options such as ports in the SSH config.
if [[ ! $ssh_target =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]*(@[a-zA-Z0-9_][a-zA-Z0-9_.-]*)?$ ]]; then
    echo 'Use an SSH alias or USER@HOST without extra options.' >&2
    exit 2
fi
if [[ $# == 2 && $interval != 4 && $interval != 6 ]]; then
    echo 'Use 4 or 6 for the timer interval, or omit it to retain the installed schedule.' >&2
    exit 2
fi

# Resolve worker paths relative to this script so the update works from any directory.
source_directory=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
bundle_directory=$(mktemp -d "${TMPDIR:-/tmp}/cftracker-sheets-bundle.XXXXXXXX")
# Remove the local temporary archive on exit, including after a failed upload.
trap 'rm -rf -- "$bundle_directory"' EXIT
archive_path="$bundle_directory/worker.tar"

# Package only the installer and its runtime files. Credentials stay in /etc/cftracker on the VPS.
# Run tar in a subshell to keep its path changes local and exclude macOS file metadata.
(
    cd "$source_directory"
    COPYFILE_DISABLE=1 tar -cf "$archive_path" deploy-sheets-sync.sh \
        sheets-sync/{Dockerfile,compose.yml,cftracker-sheets-sync.service} sheets-sync/*.py
)

# The quoted heredoc keeps variables such as $HOME and $1 intact for the VPS shell.
# Keep literal single quotes out of this block because the SSH command wraps it in single quotes.
remote_update=$(cat <<'REMOTE'
set -euo pipefail
umask 077
interval=$1
# The SSH session has no terminal for a password prompt. Check sudo before extracting the archive.
sudo -n true

# Read the same calendar format the installer writes. Require an explicit interval for custom timers.
if [[ $interval == keep ]]; then
    timer_file=/etc/systemd/system/cftracker-sheets-sync.timer
    if ! timer_contents=$(sudo -n cat "$timer_file"); then
        echo "Could not read the installed timer. Specify an interval of 4 or 6 hours." >&2
        exit 1
    fi
    interval=$(sed -nE "s/^OnCalendar=\*-\*-\* 00\/([46]):00:00 UTC$/\1/p" <<< "$timer_contents")
    if [[ $interval != 4 && $interval != 6 ]]; then
        echo "Could not determine the installed interval. Specify 4 or 6 hours explicitly." >&2
        exit 1
    fi
fi

# Extract to a private, unique directory so the installer gets a complete working copy of the worker.
upload_directory=$(mktemp -d "$HOME/cftracker-sheets-update.XXXXXXXX")
echo "Staging worker files in $upload_directory."
tar -xf - -C "$upload_directory"

# The installer uses the existing credentials and SQLite map, verifies the sync,
# and activates the timer. Keep the uploaded files for diagnosis if installation fails.
echo "Updating Sheets sync on a $interval-hour schedule."
sudo -n bash "$upload_directory/deploy-sheets-sync.sh" "$interval"
rm -rf -- "$upload_directory"
REMOTE
)

# Send the archive on standard input. Pass the validated interval as the remote script argument.
# Disable interactive SSH prompts so an unavailable key fails immediately.
ssh -T -o BatchMode=yes "$ssh_target" "bash -c '$remote_update' -- $interval" < "$archive_path"
