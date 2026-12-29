#!/usr/bin/env bash
# Only invoked by the branch-scoped GitHub hosted native job.
set -euo pipefail
umask 077
if [[ ${1:-} == --inside ]]; then
  shift
  host_ns=$1; uid=$2; gid=$3; test_path=$4; temp=$5
  [[ $uid != 0 && $(readlink /proc/self/ns/net) != "$host_ns" ]]
  # The newly-created namespace must have no link other than loopback.
  [[ $(ip -o link show | awk -F': ' '{print $2}') == lo ]]
  ip link set lo up
  [[ -z $(ip -4 route show default) && -z $(ip -6 route show default) ]]
  # Do not run the test, Electron, or Sidecar as root. No inherited secrets.
  exec setpriv --reuid "$uid" --regid "$gid" --clear-groups --no-new-privs \
    env -i PATH="$test_path" HOME="$temp/home" TMPDIR="$temp/tmp" \
    XDG_CONFIG_HOME="$temp/config" XDG_CACHE_HOME="$temp/cache" \
    XDG_DATA_HOME="$temp/data" XDG_RUNTIME_DIR="$temp/runtime" \
    UV_OFFLINE=1 UV_NO_SYNC=1 UV_PYTHON_DOWNLOADS=never \
    JARVIS_HINDI_SMOKE_ISOLATED=1 \
    xvfb-run -a node e2e/hindi-release-smoke.mjs
fi

[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
[[ $(id -u) != 0 ]]
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
mkdir "$temp"/{home,tmp,config,cache,data,runtime}
chmod 700 "$temp"/{home,tmp,config,cache,data,runtime}
set +e
sudo --non-interactive unshare --net --fork -- \
  bash "$PWD/e2e/hindi-release-isolated.sh" --inside \
  "$(readlink /proc/self/ns/net)" "$(id -u)" "$(id -g)" "$PATH" "$temp" >"$temp/report" 2>&1
status=$?
set -e
cat "$temp/report"
node e2e/hindi-release-report.mjs "$temp/report" "$status"
