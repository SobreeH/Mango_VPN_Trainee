#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: dispatch-opencode.sh --model <provider/model> --title <title> (--prompt <text> | --prompt-file <path>) [options]

Dispatches an OpenCode worker run on Linux via the shared OpenCode background
service (never passing --standalone, preserving the 5-key rotation avoid map).
Runs in the background by default (writing to output.log with heartbeat and
stall-timeout monitoring), or opens a visible terminal window with --window.

Options:
  --model, -m <id>                   Required model ID (e.g. psu-dot-blue/deepseek-v4.1-flash)
  --title, -t <text>                 Required short run title
  --prompt, -p <text>                Inline prompt text (mutually exclusive with --prompt-file)
  --prompt-file <path>               Read prompt text from file
  --worktree, -w <slug>              Run inside an isolated git worktree
  --session, -s <id>                 Continue an existing OpenCode session
  --attach-file, -f <path>           Attach an extra context file (-f)
  --working-directory <dir>          Working directory (default: current directory)
  --log-level <level>                all|trace|debug|info|warn|warning|error|fatal|none (default: info)
  --keep-open [true|false]           Keep terminal window open after exit (default: true)
  --no-keep-open                     Close terminal window immediately after exit
  --close-delay <seconds>            Seconds before spawned window auto-closes (default: 15, 0 = immediate)
  --heartbeat <seconds>              Progress ping interval while waiting (default: 60, 0 = off)
  --stall-timeout <seconds>          Warn if output.log is idle for N seconds; kill at 2*N (default: 180, 0 = off)
  --no-wait                          Do not wait for completion; print JSON metadata immediately
  --window                           Open a visible terminal window instead of running in background
  --no-window                        Run in the background without opening a terminal window (default)
  -h, --help                         Show this help
EOF
}

MODEL=""
TITLE=""
PROMPT=""
PROMPT_FILE=""
WORKTREE=""
SESSION=""
ATTACH_FILE=""
WORKING_DIRECTORY="$(pwd)"
LOG_LEVEL="info"
KEEP_OPEN="true"
CLOSE_DELAY="15"
HEARTBEAT_INTERVAL="60"
STALL_TIMEOUT="180"
NO_WAIT="false"
OPEN_WINDOW="false"

parse_bool() {
  local raw="${1,,}"
  case "$raw" in
    true|1|yes) echo "true" ;;
    false|0|no) echo "false" ;;
    *)
      echo "Invalid boolean value: $1" >&2
      exit 2
      ;;
  esac
}

while [[ $# -gt 0 ]]; do
  arg="$1"
  case "$arg" in
    -h|--help)
      usage
      exit 0
      ;;
    --model|-m)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      MODEL="$2"; shift 2
      ;;
    --model=*)
      MODEL="${arg#*=}"; shift
      ;;
    --title|-t)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      TITLE="$2"; shift 2
      ;;
    --title=*)
      TITLE="${arg#*=}"; shift
      ;;
    --prompt|-p)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      PROMPT="$2"; shift 2
      ;;
    --prompt=*)
      PROMPT="${arg#*=}"; shift
      ;;
    --prompt-file)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      PROMPT_FILE="$2"; shift 2
      ;;
    --prompt-file=*)
      PROMPT_FILE="${arg#*=}"; shift
      ;;
    --worktree|-w)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      WORKTREE="$2"; shift 2
      ;;
    --worktree=*)
      WORKTREE="${arg#*=}"; shift
      ;;
    --session|-s)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      SESSION="$2"; shift 2
      ;;
    --session=*)
      SESSION="${arg#*=}"; shift
      ;;
    --attach-file|-f)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      ATTACH_FILE="$2"; shift 2
      ;;
    --attach-file=*)
      ATTACH_FILE="${arg#*=}"; shift
      ;;
    --working-directory)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      WORKING_DIRECTORY="$2"; shift 2
      ;;
    --working-directory=*)
      WORKING_DIRECTORY="${arg#*=}"; shift
      ;;
    --log-level)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      LOG_LEVEL="$2"; shift 2
      ;;
    --log-level=*)
      LOG_LEVEL="${arg#*=}"; shift
      ;;
    --keep-open=*)
      KEEP_OPEN="$(parse_bool "${arg#*=}")"; shift
      ;;
    --keep-open)
      if [[ $# -ge 2 && "$2" =~ ^(true|false|1|0|yes|no)$ ]]; then
        KEEP_OPEN="$(parse_bool "$2")"; shift 2
      else
        KEEP_OPEN="true"; shift
      fi
      ;;
    --no-keep-open)
      KEEP_OPEN="false"; shift
      ;;
    --close-delay)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      CLOSE_DELAY="$2"; shift 2
      ;;
    --close-delay=*)
      CLOSE_DELAY="${arg#*=}"; shift
      ;;
    --heartbeat)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      HEARTBEAT_INTERVAL="$2"; shift 2
      ;;
    --heartbeat=*)
      HEARTBEAT_INTERVAL="${arg#*=}"; shift
      ;;
    --stall-timeout)
      [[ $# -ge 2 ]] || { echo "Missing value for $arg" >&2; exit 2; }
      STALL_TIMEOUT="$2"; shift 2
      ;;
    --stall-timeout=*)
      STALL_TIMEOUT="${arg#*=}"; shift
      ;;
    --no-wait=*)
      NO_WAIT="$(parse_bool "${arg#*=}")"; shift
      ;;
    --no-wait)
      NO_WAIT="true"; shift
      ;;
    --window=*)
      OPEN_WINDOW="$(parse_bool "${arg#*=}")"; shift
      ;;
    --window)
      OPEN_WINDOW="true"; shift
      ;;
    --no-window=*)
      if [[ "$(parse_bool "${arg#*=}")" == "true" ]]; then
        OPEN_WINDOW="false"
      else
        OPEN_WINDOW="true"
      fi
      shift
      ;;
    --no-window)
      OPEN_WINDOW="false"; shift
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

if [[ -z "${MODEL// }" ]]; then
  echo "Error: --model must be provided." >&2
  exit 2
fi

if [[ -z "${TITLE// }" ]]; then
  echo "Error: --title must be provided." >&2
  exit 2
fi

case "$LOG_LEVEL" in
  all|trace|debug|info|warn|warning|error|fatal|none) ;;
  *)
    echo "Invalid --log-level: $LOG_LEVEL" >&2
    exit 2
    ;;
esac

if ! [[ "$CLOSE_DELAY" =~ ^[0-9]+$ ]]; then
  echo "Invalid --close-delay (expected non-negative integer seconds): $CLOSE_DELAY" >&2
  exit 2
fi
if ! [[ "$HEARTBEAT_INTERVAL" =~ ^[0-9]+$ ]]; then
  echo "Invalid --heartbeat (expected non-negative integer seconds): $HEARTBEAT_INTERVAL" >&2
  exit 2
fi
if ! [[ "$STALL_TIMEOUT" =~ ^[0-9]+$ ]]; then
  echo "Invalid --stall-timeout (expected non-negative integer seconds): $STALL_TIMEOUT" >&2
  exit 2
fi
if [[ "$KEEP_OPEN" != "true" ]]; then
  CLOSE_DELAY="0"
fi

if [[ -z "${PROMPT// }" && -z "${PROMPT_FILE// }" ]]; then
  echo "Either --prompt or --prompt-file must be provided." >&2
  exit 2
fi

if [[ -n "${PROMPT// }" && -n "${PROMPT_FILE// }" ]]; then
  echo "Specify either --prompt or --prompt-file, not both." >&2
  exit 2
fi

if [[ ! -d "$WORKING_DIRECTORY" ]]; then
  echo "Working directory does not exist: $WORKING_DIRECTORY" >&2
  exit 1
fi
RESOLVED_WORKDIR="$(cd "$WORKING_DIRECTORY" && pwd -P)"

RESOLVED_ATTACH_FILE=""
if [[ -n "${ATTACH_FILE// }" ]]; then
  if [[ ! -f "$ATTACH_FILE" ]]; then
    echo "Attach file does not exist: $ATTACH_FILE" >&2
    exit 1
  fi
  RESOLVED_ATTACH_FILE="$(cd "$(dirname "$ATTACH_FILE")" && pwd -P)/$(basename "$ATTACH_FILE")"
fi

PROMPT_TEXT="$PROMPT"
if [[ -n "${PROMPT_FILE// }" ]]; then
  if [[ ! -f "$PROMPT_FILE" ]]; then
    echo "Prompt file does not exist: $PROMPT_FILE" >&2
    exit 1
  fi
  PROMPT_TEXT="$(cat "$PROMPT_FILE")"
fi

if [[ -z "${PROMPT_TEXT// }" ]]; then
  echo "Prompt text cannot be empty." >&2
  exit 1
fi

OPENCODE_BIN="$(command -v opencode || true)"
if [[ -z "$OPENCODE_BIN" && -x "$HOME/.opencode/bin/opencode" ]]; then
  OPENCODE_BIN="$HOME/.opencode/bin/opencode"
fi
if [[ -z "$OPENCODE_BIN" ]]; then
  echo "opencode CLI not found on PATH or at $HOME/.opencode/bin/opencode" >&2
  exit 1
fi

# Fast local pre-flight checks
if [[ -n "${WORKTREE// }" ]]; then
  if ! git -C "$RESOLVED_WORKDIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "Error: --worktree requires a git repository, but '$RESOLVED_WORKDIR' is not inside a git work tree." >&2
    exit 1
  fi
fi

if [[ "$MODEL" != */* ]]; then
  echo "Warning: model '$MODEL' lacks a provider prefix (expected e.g. 'psu-dot-blue/<id>')." >&2
fi

if [[ "$MODEL" == psu-dot-blue/* ]] && command -v curl >/dev/null 2>&1; then
  PROXY_CODE="$(curl -sS -m 1 -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/health 2>/dev/null || true)"
  if [[ -n "$PROXY_CODE" && "$PROXY_CODE" != "000" && "$PROXY_CODE" != "200" ]]; then
    echo "Warning: local key-rotate proxy at http://127.0.0.1:8787/health returned HTTP $PROXY_CODE." >&2
  fi
fi

TIMESTAMP="$(date '+%Y%m%d-%H%M%S')"
SLUG="$(printf '%s' "$TITLE" | sed -E 's/[^a-zA-Z0-9_-]+/-/g; s/^-+//; s/-+$//')"
if [[ -z "$SLUG" ]]; then
  SLUG="opencode-run"
fi
if [[ ${#SLUG} -gt 32 ]]; then
  SLUG="${SLUG:0:32}"
  SLUG="${SLUG%-}"
fi

if [[ -r /proc/sys/kernel/random/uuid ]]; then
  SHORT_GUID="$(tr -d '-' </proc/sys/kernel/random/uuid | cut -c1-8)"
else
  SHORT_GUID="$(printf '%08x' "$$$(date '+%s')")"
  SHORT_GUID="${SHORT_GUID:0:8}"
fi

BASE_TEMP_DIR="${TMPDIR:-/tmp}/opencode-dispatch"
RUN_DIR="${BASE_TEMP_DIR}/${TIMESTAMP}-${SLUG}-${SHORT_GUID}"
mkdir -p "$RUN_DIR"

PROMPT_PATH="${RUN_DIR}/prompt.txt"
RUNNER_SCRIPT="${RUN_DIR}/runner.sh"
LOG_PATH="${RUN_DIR}/output.log"
PID_PATH="${RUN_DIR}/runner.pid"
EXIT_CODE_PATH="${RUN_DIR}/exit.code"
TAIL_COMMAND="tail -n 50 -f \"${LOG_PATH}\""

printf '%s' "$PROMPT_TEXT" > "$PROMPT_PATH"

WORKTREE_LABEL="in-place"
if [[ -n "${WORKTREE// }" ]]; then
  WORKTREE_LABEL="$WORKTREE"
fi

SAFE_TITLE="$(printf '%s' "$TITLE" | tr '\r\n;"' '    ' | sed -E 's/[[:space:]]+/ /g; s/^ //; s/ $//')"
if [[ -z "$SAFE_TITLE" ]]; then
  SAFE_TITLE="OpenCode Worker"
fi

TERMINAL_CMD=""
if [[ "$OPEN_WINDOW" == "true" && ( -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ) ]]; then
  for candidate in konsole alacritty kitty wezterm gnome-terminal xfce4-terminal xterm; do
    if command -v "$candidate" >/dev/null 2>&1; then
      TERMINAL_CMD="$candidate"
      break
    fi
  done
fi

EFFECTIVE_CLOSE_DELAY="$CLOSE_DELAY"
if [[ "$OPEN_WINDOW" != "true" || -z "$TERMINAL_CMD" ]]; then
  EFFECTIVE_CLOSE_DELAY="0"
fi

cat > "$RUNNER_SCRIPT" <<EOF
#!/usr/bin/env bash
set -uo pipefail

export PATH="$(dirname "$OPENCODE_BIN"):\$PATH"

PID_FILE=$(printf '%q' "$PID_PATH")
EXIT_FILE=$(printf '%q' "$EXIT_CODE_PATH")
LOG_FILE=$(printf '%q' "$LOG_PATH")
PROMPT_FILE=$(printf '%q' "$PROMPT_PATH")
WORK_DIR=$(printf '%q' "$RESOLVED_WORKDIR")
MODEL=$(printf '%q' "$MODEL")
RUN_TITLE=$(printf '%q' "$SAFE_TITLE")
WORKTREE=$(printf '%q' "$WORKTREE")
SESSION_ID=$(printf '%q' "$SESSION")
ATTACH_FILE=$(printf '%q' "$RESOLVED_ATTACH_FILE")
LOG_LEVEL=$(printf '%q' "$LOG_LEVEL")
WORKTREE_LABEL=$(printf '%q' "$WORKTREE_LABEL")
OPENCODE_BIN=$(printf '%q' "$OPENCODE_BIN")
CLOSE_DELAY=$(printf '%q' "$EFFECTIVE_CLOSE_DELAY")

printf '%s\n' "\$\$" > "\$PID_FILE"
printf '\033]0;OpenCode: %s [%s]\007' "\$RUN_TITLE" "\$MODEL"

cd "\$WORK_DIR" || exit 1
START_EPOCH="\$(date +%s)"
START_TIME="\$(date '+%Y-%m-%d %H:%M:%S')"

echo "========================================================================"
echo " OpenCode Worker : \$RUN_TITLE"
echo " Model           : \$MODEL"
echo " Working Dir     : \$WORK_DIR"
echo " Isolation       : \$WORKTREE_LABEL"
echo " Log Level       : \$LOG_LEVEL (--thinking --print-logs)"
echo " Log File        : \$LOG_FILE"
echo " Started         : \$START_TIME"
echo "========================================================================"
echo ""

PROMPT_CONTENT="\$(cat "\$PROMPT_FILE")"
OC_ARGS=(
  "run"
  "-m" "\$MODEL"
  "--auto"
  "--archived"
  "--thinking"
  "--print-logs"
  "--log-level" "\$LOG_LEVEL"
  "--title" "\$RUN_TITLE"
)
if [[ -n "\${WORKTREE// }" ]]; then
  OC_ARGS+=("--worktree" "\$WORKTREE")
fi
if [[ -n "\${SESSION_ID// }" ]]; then
  OC_ARGS+=("--session" "\$SESSION_ID")
fi
if [[ -n "\${ATTACH_FILE// }" ]]; then
  OC_ARGS+=("-f" "\$ATTACH_FILE")
fi
OC_ARGS+=("\$PROMPT_CONTENT")

EXIT_CODE=1
set +e
"\$OPENCODE_BIN" "\${OC_ARGS[@]}" </dev/null 2>&1 | tee "\$LOG_FILE"
EXIT_CODE=\${PIPESTATUS[0]}
set -e

printf '%s' "\$EXIT_CODE" > "\$EXIT_FILE"
END_EPOCH="\$(date +%s)"
ELAPSED=\$((END_EPOCH - START_EPOCH))
ELAPSED_FMT="\$(printf '%02d:%02d:%02d' \$((ELAPSED/3600)) \$(((ELAPSED%3600)/60)) \$((ELAPSED%60)))"

if [[ "\$EXIT_CODE" -ne 0 && -f "\$LOG_FILE" ]]; then
  DIAG_MSG=""
  if grep -qiE '\[ESCALATE_MODEL\]' "\$LOG_FILE"; then
    DIAG_MSG="[DIAGNOSIS] Worker requested model escalation ([ESCALATE_MODEL]). Re-dispatch on the next higher capability tier."
  elif grep -qiE '403.*(model not available|not allowed|unsupported|model_not_found)|(model not available|not allowed|unsupported|model_not_found).*403|HTTP 403' "\$LOG_FILE"; then
    DIAG_MSG="[DIAGNOSIS] Detected HTTP 403 / model-unavailable error for '\$MODEL'. Switch to an alternate model family in the same tier (e.g. glm-5.4 <-> qwen4-max / glm-5.3 / qwen3.7-plus, gpt-5.6-luna <-> glm-5, claude-haiku-5.5 <-> gpt-6-luna <-> deepseek-v4.1-flash)."
  elif grep -qiE '429.*(daily|credit|exhausted|quota|rate.?limit)|(daily|credit|exhausted|quota|rate.?limit).*429|all.*keys.*exhausted' "\$LOG_FILE"; then
    DIAG_MSG="[DIAGNOSIS] Detected HTTP 429 / quota exhaustion. All 5 rotated keys may have hit the daily limit (resets 00:01 GMT+7). Check 'curl http://127.0.0.1:8787/health' or fall back to 'psu-dot-blue/psu-qwen' or 'psu-dot-blue/psu-gemma'."
  fi
  if [[ -n "\$DIAG_MSG" ]]; then
    printf '\n%s\n' "\$DIAG_MSG" | tee -a "\$LOG_FILE"
  fi
elif [[ -f "\$LOG_FILE" ]] && grep -qiE '\[ESCALATE_MODEL\]' "\$LOG_FILE"; then
  DIAG_MSG="[DIAGNOSIS] Worker requested model escalation ([ESCALATE_MODEL]). Re-dispatch on the next higher capability tier."
  printf '\n%s\n' "\$DIAG_MSG" | tee -a "\$LOG_FILE"
fi

echo ""
echo "========================================================================"
echo " Completed       : Exit Code \$EXIT_CODE (Elapsed: \$ELAPSED_FMT)"
echo " Log File        : \$LOG_FILE"
echo "========================================================================"
if [[ "\$CLOSE_DELAY" -gt 0 ]]; then
  echo "Window will close automatically in \${CLOSE_DELAY}s (press Enter to close now)..."
  if [[ -r /dev/tty ]]; then
    read -t "\$CLOSE_DELAY" -r </dev/tty || true
  else
    sleep "\$CLOSE_DELAY"
  fi
fi
exit "\$EXIT_CODE"
EOF

chmod +x "$RUNNER_SCRIPT"

json_escape() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\r'/\\r}"
  s="${s//$'\t'/\\t}"
  printf '%s' "$s"
}

emit_metadata_json() {
  printf '{"runDir":"%s","logFile":"%s","exitCodeFile":"%s","pidFile":"%s","model":"%s","title":"%s","worktree":"%s","tailCommand":"%s"}\n' \
    "$(json_escape "$RUN_DIR")" \
    "$(json_escape "$LOG_PATH")" \
    "$(json_escape "$EXIT_CODE_PATH")" \
    "$(json_escape "$PID_PATH")" \
    "$(json_escape "$MODEL")" \
    "$(json_escape "$SAFE_TITLE")" \
    "$(json_escape "$WORKTREE_LABEL")" \
    "$(json_escape "$TAIL_COMMAND")"
}

if [[ "$OPEN_WINDOW" == "true" && -n "$TERMINAL_CMD" ]]; then
  case "$TERMINAL_CMD" in
    konsole)
      nohup konsole -p "tabtitle=OpenCode: $SAFE_TITLE" --workdir "$RESOLVED_WORKDIR" -e bash "$RUNNER_SCRIPT" >/dev/null 2>&1 &
      ;;
    alacritty)
      nohup alacritty --title "OpenCode: $SAFE_TITLE" --working-directory "$RESOLVED_WORKDIR" -e bash "$RUNNER_SCRIPT" >/dev/null 2>&1 &
      ;;
    kitty)
      nohup kitty --title "OpenCode: $SAFE_TITLE" --directory "$RESOLVED_WORKDIR" bash "$RUNNER_SCRIPT" >/dev/null 2>&1 &
      ;;
    wezterm)
      nohup wezterm start --cwd "$RESOLVED_WORKDIR" -- bash "$RUNNER_SCRIPT" >/dev/null 2>&1 &
      ;;
    gnome-terminal)
      nohup gnome-terminal --title="OpenCode: $SAFE_TITLE" --working-directory="$RESOLVED_WORKDIR" -- bash "$RUNNER_SCRIPT" >/dev/null 2>&1 &
      ;;
    xfce4-terminal)
      nohup xfce4-terminal --title="OpenCode: $SAFE_TITLE" --working-directory="$RESOLVED_WORKDIR" -x bash "$RUNNER_SCRIPT" >/dev/null 2>&1 &
      ;;
    xterm)
      nohup xterm -T "OpenCode: $SAFE_TITLE" -e bash "$RUNNER_SCRIPT" >/dev/null 2>&1 &
      ;;
  esac
  echo "Dispatched OpenCode in new $TERMINAL_CMD window | Model: $MODEL | Title: $SAFE_TITLE | Isolation: $WORKTREE_LABEL | Log: $LOG_PATH"
else
  if [[ "$OPEN_WINDOW" == "true" ]]; then
    echo "No graphical display or supported Linux terminal detected; running in background."
  fi
  nohup bash "$RUNNER_SCRIPT" >/dev/null 2>&1 &
  echo "Dispatched OpenCode in background | Model: $MODEL | Title: $SAFE_TITLE | Isolation: $WORKTREE_LABEL | Log: $LOG_PATH"
fi

if [[ "$NO_WAIT" == "true" ]]; then
  emit_metadata_json
  exit 0
fi

DEADLINE=$(( $(date +%s) + 20 ))
while [[ ! -f "$PID_PATH" && $(date +%s) -lt $DEADLINE ]]; do
  sleep 0.25
done

if [[ ! -f "$PID_PATH" ]]; then
  echo "Timed out after 20s waiting for runner PID file at $PID_PATH (worker failed to start)." >&2
  exit 1
fi

RUNNER_PID="$(tr -d '[:space:]' < "$PID_PATH")"
if [[ ! "$RUNNER_PID" =~ ^[0-9]+$ ]]; then
  echo "Invalid runner PID '$RUNNER_PID' in $PID_PATH" >&2
  exit 1
fi

WAIT_START_EPOCH="$(date +%s)"
LAST_HEARTBEAT_EPOCH="$WAIT_START_EPOCH"
LAST_LOG_SIZE=0
LAST_ACTIVITY_EPOCH="$WAIT_START_EPOCH"
STALL_WARNED="false"

while [[ ! -f "$EXIT_CODE_PATH" ]]; do
  if ! kill -0 "$RUNNER_PID" 2>/dev/null; then
    sleep 0.5
    if [[ ! -f "$EXIT_CODE_PATH" ]]; then
      echo "OpenCode runner (PID $RUNNER_PID) exited before completion. Partial log: $LOG_PATH" >&2
      exit 1
    fi
    break
  fi

  NOW_EPOCH="$(date +%s)"
  CUR_LOG_SIZE=0
  if [[ -f "$LOG_PATH" ]]; then
    CUR_LOG_SIZE="$(wc -c < "$LOG_PATH" 2>/dev/null || echo 0)"
  fi
  if [[ "$CUR_LOG_SIZE" -ne "$LAST_LOG_SIZE" ]]; then
    LAST_LOG_SIZE="$CUR_LOG_SIZE"
    LAST_ACTIVITY_EPOCH="$NOW_EPOCH"
    STALL_WARNED="false"
  fi

  IDLE_SECS=$((NOW_EPOCH - LAST_ACTIVITY_EPOCH))
  ELAPSED_SECS=$((NOW_EPOCH - WAIT_START_EPOCH))

  if [[ "$HEARTBEAT_INTERVAL" -gt 0 && $((NOW_EPOCH - LAST_HEARTBEAT_EPOCH)) -ge "$HEARTBEAT_INTERVAL" ]]; then
    LAST_HEARTBEAT_EPOCH="$NOW_EPOCH"
    echo "[HEARTBEAT $(date '+%H:%M:%S')] OpenCode '$SAFE_TITLE' ($MODEL) running | Elapsed: ${ELAPSED_SECS}s | Log: ${CUR_LOG_SIZE}B (idle ${IDLE_SECS}s)"
  fi

  if [[ "$STALL_TIMEOUT" -gt 0 && "$STALL_WARNED" == "false" && "$IDLE_SECS" -ge "$STALL_TIMEOUT" ]]; then
    STALL_WARNED="true"
    echo "[STALL WARNING $(date '+%H:%M:%S')] No new output in $LOG_PATH for ${IDLE_SECS}s. Worker may be hung; will auto-terminate at $((STALL_TIMEOUT * 2))s if still idle." >&2
  fi

  if [[ "$STALL_TIMEOUT" -gt 0 && "$IDLE_SECS" -ge $((STALL_TIMEOUT * 2)) ]]; then
    HARD_MSG="[STALL TIMEOUT $(date '+%H:%M:%S')] No new output for ${IDLE_SECS}s (2x StallTimeout=${STALL_TIMEOUT}s). Terminating hung worker (PID $RUNNER_PID) with exit code 124."
    echo "$HARD_MSG" >&2
    printf '\n%s\n' "$HARD_MSG" >> "$LOG_PATH" 2>/dev/null || true
    pkill -TERM -P "$RUNNER_PID" 2>/dev/null || true
    kill -TERM "$RUNNER_PID" 2>/dev/null || true
    sleep 1
    pkill -KILL -P "$RUNNER_PID" 2>/dev/null || true
    kill -KILL "$RUNNER_PID" 2>/dev/null || true
    printf '124' > "$EXIT_CODE_PATH"
    break
  fi

  sleep 0.5
done

WORKER_EXIT_TEXT="$(tr -d '[:space:]' < "$EXIT_CODE_PATH")"
if [[ "$WORKER_EXIT_TEXT" =~ ^-?[0-9]+$ ]]; then
  WORKER_EXIT_CODE="$WORKER_EXIT_TEXT"
else
  WORKER_EXIT_CODE=1
fi

echo "OpenCode run finished | Exit Code: $WORKER_EXIT_CODE | Log: $LOG_PATH"
if [[ -f "$LOG_PATH" ]]; then
  echo "--- Tail of output.log (last 40 lines) ---"
  tail -n 40 "$LOG_PATH"
fi

exit "$WORKER_EXIT_CODE"
