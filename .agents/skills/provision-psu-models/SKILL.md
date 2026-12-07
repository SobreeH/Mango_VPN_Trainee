---
name: provision-psu-models
description: Provision OpenCode CLI worker runs on psu-dot-blue models matched by task capability and credit multiplier. Use when delegating coding, architecture, debugging, code review, research, or parallel tickets to OpenCode runners, or when choosing a psu-dot-blue model tier.
---

# Provisioning `psu-dot-blue` Models via OpenCode

Provision verbose Linux worker runs through the `opencode` CLI against the university `psu-dot-blue` provider (`https://ai.psu.blue/v1`), running in the background by default (`output.log` + heartbeat/stall-timeout monitor) so progress, thinking blocks, and logs are captured cleanly without popping up new terminal windows (pass `--window` to opt in to a visible terminal).

## Key Rotation & Quota Invariants (5 Keys, Reset 00:01 GMT+7)

`psu-dot-blue` rotates across 5 API keys (`PSU_DOT_BLUE_KEYS`) via the `psu-key-rotate` OpenCode plugin, with daily quota resetting at **00:01 GMT+7 (Bangkok)**:

- **Keep `--standalone` off**: Always run against the shared OpenCode background service (default). The service holds the in-memory `avoid` map so keys marked exhausted (`429` daily credit) stay skipped until 00:01 GMT+7 instead of being re-probed from key `#0` on every spawn.
- **Model-specific `403` vs. key exhaustion**: The rotation plugin does not rotate on `403` errors mentioning `model not available/allowed/unsupported`. If a run fails with a model-specific `403`, switch to an alternate model family in the same tier.
- **All-key daily exhaustion fallback**: If all 5 keys hit daily credit exhaustion before 00:01 GMT+7, switch non-critical tasks to the zero-credit models (`psu-dot-blue/psu-qwen` or `psu-dot-blue/psu-gemma`) or check `curl http://127.0.0.1:8787/health` if the local key-rotate proxy is active.

## Task-Efficiency Routing Matrix

Match the **smallest/cheapest sufficient tier** to the job so `×2`/`×3` credits are saved for long, complex thinking tasks and large contexts, while simple fixes, lookups, and lightweight edits default to `Free (0×)` or `×1` flash/27B models.

| Tier (Cost) | Primary Models (`psu-dot-blue/<id>`) | Alternate / Fallback in Tier | Best-Fit Jobs |
| :--- | :--- | :--- | :--- |
| **Zero-Credit (`Free`, `0×`)** | `psu-qwen`<br>`psu-gemma` | `psu-qwen` ↔ `psu-gemma` | Simple 1-file fixes (typos, imports, lint), finding latest info / quick file or doc lookups, summarizing logs/diffs, commit messages, formatting, and quota-exhausted fallback |
| **Compact Fast (`×1` Flash/27B)** | `deepseek-v4.1-flash`<br>`qwen3.8-27b`<br>`qwen3.6-flash` | `qwen3.6-27b`, `gpt-4o-mini`, `deepseek-v4-flash-0731` | Fast multi-file codebase exploration, finding info across files, straightforward bug fixes, adding/updating unit tests, Thai/English docs |
| **Frontier Fast (`×1` Flagship)** | `claude-haiku-5.5`<br>`gpt-6-luna` | `qwen3.6-plus`, `deepseek-chat` | Focused single-module coding, TDD test suites, standards/spec code review, targeted debugging with clear repro |
| **Mid-Tier (`×2`)** | `gpt-5.6-luna`<br>`glm-5` | `glm-5` ↔ `gpt-5.6-luna` | Multi-file feature implementation, end-to-end API + UI wiring, schema/contract migrations, moderate cross-file refactors |
| **Heavy Thinking (`×3`)** | `glm-5.4`<br>`qwen4-max` | `glm-5.4` ↔ `qwen4-max`, `glm-5.3`, `qwen3.7-plus` | Long, complex tasks requiring deep thinking & large context: hard root-cause bug diagnosis, cross-package architecture, security/concurrency audits, complex spec design |

### Efficiency & Escalation Rules
1. **Default down, escalate up**: If a task is a simple fix, quick info lookup, or single-file tweak, start at **`Free` (`psu-qwen` / `psu-gemma`)** or **`×1` Flash/27B (`deepseek-v4.1-flash` / `qwen3.6-flash`)**. Only escalate to `×2` or `×3` if the task spans many files, requires deep architectural/multi-step thinking, or fails at the lower tier.
2. **Reserve `×3` for thinking + large context**: Use `glm-5.4` or `qwen4-max` (with `glm-5.3` / `qwen3.7-plus` as in-tier fallbacks) only when the prompt involves large cross-module context, subtle concurrency/state bugs, or architectural design where `--thinking` reasoning pays off.
3. **Dynamic discovery**: If a model ID is rejected as unknown, run `opencode models` to verify the live `psu-dot-blue/*` catalog.

## Provisioning Procedure

### 1. Choose Model & Isolation Mode
- Match the task to the **Task-Efficiency Routing Matrix** above (starting at the lowest sufficient tier).
- Pick execution isolation:
  - **In-place** (no `--worktree`): Read-only exploration, code review, research, or a single sequential edit when no other worker is modifying the working tree.
  - **Isolated worktree** (`--worktree <task-slug>`): Concurrent/parallel file-modifying runs, or risky refactors that must pass verification before merging.
- **Completion criterion**: Every dispatched run has an explicit `psu-dot-blue/<model>` and an isolation mode guaranteed not to collide on dirty files.

### 2. Compose a Pointer-Based Prompt
- Communicate through **context pointers** rather than inlining file contents:
  - Exact file paths and line ranges to read or edit.
  - Contract or ticket references (`packages/shared/src/contracts.ts`, issue ID, or spec section).
  - Exact verification command the worker must pass before finishing (e.g., `npm run build`, test suite).
- Include **progress, hang-safety, and model-escalation instructions** in the prompt:
  - Print brief `[PROGRESS] <step>: <status>` lines as you work so `output.log` stays current.
  - Do not hang on any single command or test; use bounded timeouts and abort/report if a process stalls.
  - If the task proves too complex, too large for your context, or you are stuck after 2 failed attempts, stop spinning and output `[ESCALATE_MODEL] Reason: <why> | Suggested: <×2 or ×3 model>` so the caller can re-dispatch on a stronger tier.
- Attach a reference file with `-f <path>` only when a local scratch/spec file is outside normal repo discovery.
- **Completion criterion**: The prompt names the target files, constraints, progress/escalation expectations, and the exact verification command that defines done.

### 3. Dispatch the OpenCode Run
Dispatch via `~/.gemini/config/skills/provision-psu-models/scripts/dispatch-opencode.sh`. If a project defines a local override at `./.agents/skills/provision-psu-models/scripts/dispatch-opencode.sh`, prefer that local script. The script runs fast local pre-flight checks (`--worktree` git-repo validation, provider-prefix warning, optional `127.0.0.1:8787/health` check), runs the worker in the background by default while streaming `--thinking --print-logs --log-level info` to `output.log`, monitors progress with heartbeats and stall auto-termination, diagnoses `403`/`429`/`[ESCALATE_MODEL]` outcomes on exit, and leaves `--standalone` off so the shared service keeps its 5-key rotation `avoid` map intact. Pass `--window` to open a visible Linux terminal window (`konsole` → `alacritty` → `kitty` → `wezterm` → `gnome-terminal` → `xfce4-terminal` → `xterm`, auto-closing 15s after completion via `--close-delay <sec>`, or `0` with `--no-keep-open`).

- **Single / Read-only / Sequential Run** (runs in the background and waits for completion with heartbeat/stall monitoring):
  ```bash
  ~/.gemini/config/skills/provision-psu-models/scripts/dispatch-opencode.sh \
    --model "psu-dot-blue/<model>" \
    --title "<short-task-title>" \
    --prompt "<pointer-based prompt>"
  ```
- **Parallel Modifying Runs (Isolated Git Worktrees)** (`--worktree` + `--no-wait` launches multiple background workers concurrently; inspect each returned `exitCodeFile` and `logFile` afterward):
  ```bash
  ~/.gemini/config/skills/provision-psu-models/scripts/dispatch-opencode.sh \
    --model "psu-dot-blue/<model>" \
    --worktree "<task-slug>" \
    --title "<short-task-title>" \
    --prompt "<pointer-based prompt>" \
    --no-wait
  ```
- **Multi-turn Continuation** (follow-up in the same worker session):
  Pass `--session "<session-id>"` (or read long prompts from a file with `--prompt-file <path>` and attach extra context with `--attach-file <path>`).
- **Visible Terminal Opt-In** (when you want to watch live output in a new Linux terminal window):
  Pass `--window` (`--no-window` is kept as a backwards-compatible no-op).
- **Completion criterion**: The worker writes `0` to `exit.code` and produces its final report or diff.

### 4. Verify & Integrate
- Inspect `git status -s` and `git diff` (in the main tree or the worker's worktree).
- Run the deterministic verification gates (`npm run build` or target test suite).
- For worktree runs: merge the verified branch into the integration branch and clean up the worktree (`git worktree remove <path>`).
- If the run failed or stalled with:
  - **`[ESCALATE_MODEL]` request in `output.log`**: Re-dispatch the task (or remaining work) on the next capability tier (`Free` → `×1` → `×2` → `×3`), passing the partial findings/diff.
  - **`[STALL WARNING]` / Exit `124` (stall auto-termination)**: The script pings progress every `60s` (`--heartbeat`), warns at `180s` (`--stall-timeout`), and auto-terminates hung workers at `360s` (`2× --stall-timeout`) with exit code `124`. Inspect `output.log` and re-dispatch with tighter command timeouts or a higher-tier model.
  - **`403` model not allowed/available**: Re-dispatch once with an alternate model family in the same capability tier.
  - **`429` daily credit exhausted on all 5 keys**: Report that the 5 rotated keys have hit the daily limit (resets at 00:01 GMT+7) and offer to continue on `psu-dot-blue/psu-qwen` (`Free`) or pause until reset.
- **Completion criterion**: All automated build/test checks pass on the integrated changes and temporary worktrees are cleaned up.
