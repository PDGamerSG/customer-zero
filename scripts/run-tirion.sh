#!/bin/bash
# Copy of the script that starts every Tirion run of this project, for the build and for the crew.
# Written by Claude Code during set-up on 23 December 2026. Everything it starts is Tirion.
# Run one headless Tirion change through the signed-in Claude plan.
# Usage: run-tirion.sh <repo-folder> <prompt-file>
# Exits with Tirion's exit code. The last line printed is the result-file path.
# Optional env: TIRION_MODEL, TIRION_TIMEOUT (seconds), TIRION_MAX_REQUESTS,
#               TIRION_RESUME (session id to continue),
#               TIRION_RUN_DIR (where the output goes; default: tirion-runs/ beside this script)
set -u
usage() { echo "usage: $0 <repo-folder> <prompt-file>" >&2; exit 2; }
[ $# -eq 2 ] || usage
repo=$(cd "$1" 2>/dev/null && pwd -P) || { echo "no such repo folder: $1" >&2; exit 2; }
[ -f "$2" ] || { echo "no such prompt file: $2" >&2; exit 2; }
prompt=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
here=$(cd "$(dirname "$0")" && pwd -P)

model=${TIRION_MODEL:-claude-sonnet-5-6}
limit=${TIRION_TIMEOUT:-900}
requests=${TIRION_MAX_REQUESTS:-60}
run=${TIRION_RUN_DIR:-$here/tirion-runs/$(basename "$repo")-$(date +%Y%m%dT%H%M%S)-$$}
mkdir -p "$run" || exit 2
run=$(cd "$run" && pwd -P)
result=$run/result.json
rm -f "$result"  # never leave an old result behind if a run folder is reused
resume=()
[ -z "${TIRION_RESUME:-}" ] || resume=(--resume "$TIRION_RESUME")

# Clean environment: drops ANTHROPIC_BASE_URL and every key or token of the caller.
# ~/.local/bin comes first, so Tirion finds a new enough Claude Code.
env -i HOME="$HOME" USER="${USER:-$(id -un)}" LANG=en_US.UTF-8 \
  PATH="$HOME/.nvm/versions/node/v22.24.0/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  TIRION_SESSION_EXPORT_FILE="$run/session.json" \
  "$HOME/.local/bin/tirion" --prompt "@$prompt" --cd "$repo" \
    --mode build --access workspace --shell-sandbox required \
    --prompt-permission-mode fail-on-ask --allow-network=deny \
    --no-subagents --no-memory-auto-save \
    --build-provider-profile claude-plan --build-base-model "$model" \
    --max-model-requests "$requests" --timeout "$limit" \
    --format jsonl --result-file "$result" ${resume[@]+"${resume[@]}"} \
    > "$run/events.jsonl" 2> "$run/stderr.log" < /dev/null &
child=$!
echo "$child" > "$run/tirion.pid"
trap 'kill -TERM "$child" 2>/dev/null' TERM INT HUP

# Watchdog: stops Tirion if this wrapper is killed (even with -9), or if Tirion
# is still alive 60 seconds after its own timeout. Shell commands started by
# Tirion live in their own process groups and outlive a killed Tirion, so the
# watchdog remembers them (pid + start time) and stops any that are left.
wrapper=$$
started() { LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null; }
(
  trap '' HUP INT TERM
  end=$(( $(date +%s) + limit + 60 ))
  seen=$run/children.txt; : > "$seen"
  while kill -0 "$child" 2>/dev/null; do
    for pid in $(ps -axo pid=,ppid=,pgid=,command= | awk -v p="$child" \
        '$2 == p && $1 == $3 && !/__tirion_telemetry_sender/ { print $1 }'); do
      grep -q "^$pid " "$seen" || echo "$pid $(started "$pid")" >> "$seen"
    done
    if ! kill -0 "$wrapper" 2>/dev/null || [ "$(date +%s)" -ge "$end" ]; then
      kill -TERM "$child" 2>/dev/null
      for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$child" 2>/dev/null || break; sleep 1; done
      kill -KILL "$child" 2>/dev/null
      break
    fi
    sleep 1
  done
  while read -r pid when; do
    [ -n "$when" ] && [ "$(started "$pid" | xargs)" = "$(echo "$when" | xargs)" ] || continue
    echo "stopped leftover group $pid" >> "$run/cleanup.log"
    kill -KILL -- "-$pid" 2>/dev/null
  done < "$seen"
  rm -f "$seen" "$run/tirion.pid"
) > /dev/null 2>&1 &
watchdog=$!

wait "$child"; code=$?
while kill -0 "$child" 2>/dev/null; do wait "$child"; code=$?; done
wait "$watchdog" 2>/dev/null
echo "exit=$code model=$model run=$run"
echo "$result"
exit "$code"
