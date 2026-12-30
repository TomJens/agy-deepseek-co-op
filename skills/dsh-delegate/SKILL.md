---
name: dsh-delegate
description: >-
  Plan architecture and step-by-step specs in Antigravity (Gemini), then delegate
  heavy multi-file implementations to DeepSeek Harness (`dsh`) or bounded/local/API
  tasks to OpenAI-compatible endpoints (`lmstudio`, including LM Studio, Ollama, vLLM,
  OpenRouter, SiliconFlow, DeepSeek API, OpenAI, or custom) via sync or async MCP tools,
  optionally isolated in Git worktrees, and review the results.
  Do NOT use for small fixes or lightweight edits.
---

# Gemini Planner + Dual-Backend Subagent Executor (DSH & OpenAI-Compatible)

Use this workflow **only when offloading heavy, repetitive, or bounded/local coding work** from **Antigravity (Orchestrator: planning, specs, review, verification)** to **DeepSeek Harness (`backend: "deepseek"`)** or an **OpenAI-compatible backend (`backend: "lmstudio"`)**.

## When to Delegate vs. Edit Directly

### Delegate to DeepSeek (`backend: "deepseek"`)
- **Large multi-file features or refactors**: Work spanning `>= 3` code files or generating substantial new implementation (`>= 150–200` lines).
- **Complex cross-module migrations**: Tasks requiring deep multi-file reasoning or large context windows.
- **Explicit user request**: The user asks to hand the step off to DeepSeek / DSH.

### Delegate to OpenAI-Compatible Endpoint (`backend: "lmstudio"`)
- **Local / offline / privacy-sensitive tasks**: Processing local logs, private files, or zero-cost local inference via LM Studio, Ollama, or vLLM / llama.cpp.
- **Remote OpenAI-compatible APIs**: Calling OpenRouter, SiliconFlow, DeepSeek API, OpenAI, or custom endpoints with an optional Bearer API key. Local endpoints serialize by default to prevent VRAM OOM, whereas remote endpoints run concurrently.
- **Bounded mechanical work**: Unit test generation for explicit target files, boilerplate/CRUD scaffolding, localized edits (`1–2` files), or pure text/code generation (`mode: "chat"`).
- **Explicit user request**: The user asks to run the subtask on LM Studio, Ollama, or a configured OpenAI-compatible model.

### Edit Directly in Antigravity (Do NOT Delegate)
- Quick bug fixes, small adjustments, or 1–2 file edits under ~150 lines.
- Config files, documentation, copy edits, CSS tweaks, version bumps, or exploratory checks.
- Any task where the **Deepseek Co-Op** toggle switch is set to **OFF (Paused)** in the settings panel.

## Tools & Settings UI (`deepseek-co-op_dsh` MCP)

- **`open_coop_settings`**: Opens the **Deepseek Co-Op** settings & task dashboard (also in Antigravity's sidebar and side pane `+` menu) with a one-click **Co-Op ON/OFF switch**, **DeepSeek / OpenAI-Compatible** backend switcher, endpoint presets & optional API key storage, Git worktree default toggle, live task monitor, and worktree **Merge / Discard** controls.
- **`list_lmstudio_models`**: Checks connectivity on the configured OpenAI-compatible endpoint (auto-starting localhost LM Studio via `lms server start` when applicable) and lists available models.
- **`run_dsh_task`**: Synchronous execution for either backend (`backend`: `"deepseek"` | `"lmstudio"`), supporting `worktree: true` (and optional `baseRef`) for Git worktree isolation. For `backend: "lmstudio"`, supports `mode: "agent"` (5 workspace-sandboxed tools: `list_files`, `read_file`, `write_file`, `edit_file`, `run_command`) or `mode: "chat"` (pure streaming generation), plus `maxTurns`.
- **`dispatch_dsh_task` + `get_dsh_task_status` + `cancel_dsh_task`**: Asynchronous execution (`dsh-*` and `lms-*` task IDs) for longer batches without hitting MCP timeouts. Local OpenAI-compatible tasks respect the **Single-GPU Serial Queue** setting (`queued` -> `running`) so concurrent dispatches do not OOM local VRAM.
- **`manage_worktree`**: Inspects (`inspect` -> `git status` + unified diff), merges (`merge`), or discards (`discard`) a finished task's temporary `coop/<taskId>` Git worktree branch.
- **Safety Patch (DSH)**: [headless-safe.patch.yml](./resources/headless-safe.patch.yml) keeps `sandbox-policy` at `workspace-write` while setting `approval.policy: never`.

## Workflow

### 1. Plan & Write Self-Contained Step Docs (Gemini)
1. Confirm the task justifies delegation (and that Co-Op is switched ON).
2. Pick the right backend (`deepseek` vs `lmstudio`), or omit `backend` to use the panel's active default. If using `lmstudio`, call `list_lmstudio_models` first when unsure which model is available.
3. For multi-file builds, write cohesive step specs under `docs/dsh-plan/` (e.g. `step-01.md`). For small local models (7B–26B), keep instructions extra focused and self-contained:
   - Exact target file paths (new or existing)
   - Required interfaces, types, signatures, and behavior
   - Explicit out-of-scope / do-not-touch boundaries
   - Exact verification command(s) to run after editing

### 2. Delegate Implementation (Direct or Worktree-Isolated)
When running directly in `workspaceDir`, never edit the same files concurrently while an executor task is active. To work in parallel safely (or run concurrent remote tasks without file conflicts), pass `worktree: true` (or enable the default worktree setting):

- **Medium batch (sync)**: Call `run_dsh_task` with `workspaceDir`, `task`, and optional `backend` / `model` / `mode` / `maxTurns` / `worktree` / `baseRef`.
- **Heavy / long batch (async)**: Call `dispatch_dsh_task` to get a `taskId`, then poll with `get_dsh_task_status` (or cancel with `cancel_dsh_task`).
- **If paused**: If a call returns a paused message because the user turned off the Co-Op switch, do not retry; complete the task directly in Antigravity.

### 3. Review & Verify (Gemini)
1. If `worktree: true` was used, inspect changes via `manage_worktree(taskId, action: "inspect")` before merging, then run `manage_worktree(taskId, action: "merge")` to apply cleanly (or `"discard"` to drop; users can also merge/discard directly from Task Monitor).
2. Otherwise, inspect `git status` and `git diff` in the workspace directly.
3. Run the project's tests, typechecks, or linters to independently verify the step.
4. Fix minor polish issues directly in Antigravity; only re-dispatch if large rework is needed.
