---
name: dsh-delegate
description: >-
  Plan architecture and step-by-step specs in Antigravity (Gemini), then delegate
  heavy multi-file implementations to DeepSeek Harness (`dsh`) or bounded/local/privacy
  tasks to local LM Studio models via sync or async MCP tools and review the results.
  Do NOT use for small fixes or lightweight edits.
---

# Gemini Planner + Dual-Backend Subagent Executor (DSH & LM Studio)

Use this workflow **only when offloading heavy, repetitive, or local-bounded coding work** from **Antigravity (Orchestrator: planning, specs, review, verification)** to **DeepSeek Harness (`backend: "deepseek"`)** or **local LM Studio (`backend: "lmstudio"`)**.

## When to Delegate vs. Edit Directly

### Delegate to DeepSeek (`backend: "deepseek"`)
- **Large multi-file features or refactors**: Work spanning `>= 3` code files or generating substantial new implementation (`>= 150–200` lines).
- **Complex cross-module migrations**: Tasks requiring deep multi-file reasoning or large context windows.
- **Explicit user request**: The user asks to hand the step off to DeepSeek / DSH.

### Delegate to LM Studio (`backend: "lmstudio"`)
- **Local / offline / privacy-sensitive tasks**: Processing local logs, private files, or zero-cost local inference on GPU.
- **Bounded mechanical work**: Unit test generation for explicit target files, boilerplate/CRUD scaffolding, localized edits (`1–2` files), or pure text/code generation (`mode: "chat"`).
- **Explicit user request**: The user asks to run the subtask on LM Studio or a local small model.

### Edit Directly in Antigravity (Do NOT Delegate)
- Quick bug fixes, small adjustments, or 1–2 file edits under ~150 lines.
- Config files, documentation, copy edits, CSS tweaks, version bumps, or exploratory checks.
- Any task where the **Deepseek Co-Op** toggle switch is set to **OFF (Paused)** in the settings panel.

## Tools & Settings UI (`deepseek-co-op_dsh` MCP)

- **`open_coop_settings`**: Opens the **Deepseek Co-Op** settings & task dashboard (also in Antigravity's sidebar and side pane `+` menu) with a one-click **Co-Op ON/OFF switch**, **DeepSeek / LM Studio** backend switcher, LM Studio model auto-discovery, DeepSeek API key auto-setup, `DSH_HOME` / `DSH_BIN` paths, and unified live task monitor.
- **`list_lmstudio_models`**: Checks LM Studio connectivity (`GET /v1/models`) and lists currently loaded local models.
- **`run_dsh_task`**: Synchronous execution for either backend (`backend`: `"deepseek"` | `"lmstudio"`). For LM Studio, supports `mode: "agent"` (5 workspace-sandboxed tools: `list_files`, `read_file`, `write_file`, `edit_file`, `run_command`) or `mode: "chat"` (pure streaming generation), plus `maxTurns`.
- **`dispatch_dsh_task` + `get_dsh_task_status` + `cancel_dsh_task`**: Asynchronous execution (`dsh-*` and `lms-*` task IDs) for longer batches without hitting MCP timeouts. LM Studio tasks automatically respect the **Single-GPU Serial Queue** setting (`queued` -> `running`) so concurrent dispatches do not OOM local VRAM.
- **Safety Patch (DSH)**: [headless-safe.patch.yml](./resources/headless-safe.patch.yml) keeps `sandbox-policy` at `workspace-write` while setting `approval.policy: never`.

## Workflow

### 1. Plan & Write Self-Contained Step Docs (Gemini)
1. Confirm the task justifies delegation (and that Co-Op is switched ON).
2. Pick the right backend (`deepseek` vs `lmstudio`), or omit `backend` to use the panel's active default. If using `lmstudio`, call `list_lmstudio_models` first when unsure which model is loaded.
3. For multi-file builds, write cohesive step specs under `docs/dsh-plan/` (e.g. `step-01.md`). For LM Studio small models (7B–26B), keep instructions extra focused and self-contained:
   - Exact target file paths (new or existing)
   - Required interfaces, types, signatures, and behavior
   - Explicit out-of-scope / do-not-touch boundaries
   - Exact verification command(s) to run after editing

### 2. Delegate Implementation (Serial Execution)
Never edit the same files in Antigravity while an executor task is running on them.

- **Medium batch (sync)**: Call `run_dsh_task` with `workspaceDir`, `task`, and optional `backend` / `model` / `mode` / `maxTurns`.
- **Heavy / long batch (async)**: Call `dispatch_dsh_task` to get a `taskId`, then poll with `get_dsh_task_status` (or cancel with `cancel_dsh_task`).
- **If paused**: If a call returns a paused message because the user turned off the Co-Op switch, do not retry; complete the task directly in Antigravity.

### 3. Review & Verify (Gemini)
1. After the subagent finishes, inspect `git status` and `git diff` in the workspace.
2. Run the project's tests, typechecks, or linters to independently verify the step.
3. Fix minor polish issues directly in Antigravity; only re-dispatch if large rework is needed.
