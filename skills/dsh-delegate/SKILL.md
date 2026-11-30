---
name: dsh-delegate
description: >-
  Plan architecture and step-by-step specs in Antigravity (Gemini), then delegate
  ONLY large multi-file implementations or repetitive/bulk coding work to DeepSeek
  Harness (dsh headless / deepseek-flash) via sync or async MCP tools and review
  the results. Do NOT use for small fixes or lightweight edits.
---

# Gemini Planner + DeepSeek Harness (DSH) Executor

Use this workflow **only when offloading large or repetitive coding work** from **Antigravity (Orchestrator: planning, specs, review, verification)** to **DeepSeek Harness (`dsh headless`, Executor)**.

## When to Delegate vs. Edit Directly

### Delegate to DeepSeek (Use DSH)
- **Large multi-file features or refactors**: Work spanning `>= 3` code files or generating substantial new implementation (`>= 150–200` lines).
- **Repetitive / bulk work**: Batch migrations across many files, repetitive CRUD/API/schema boilerplate, converting multiple similar components, or generating comprehensive unit test suites.
- **Explicit user request**: The user specifically asks to hand the step off to DeepSeek / DSH.

### Edit Directly in Antigravity (Do NOT Use DSH)
- Quick bug fixes, small adjustments, or 1–2 file edits under ~150 lines.
- Config files, documentation, copy edits, CSS tweaks, version bumps, or exploratory checks.
- Any task where the **Deepseek Co-Op** toggle switch is set to **OFF (Paused)** in the settings panel.

## Tools & Settings UI (`deepseek-co-op_dsh` MCP)

- **`open_coop_settings`**: Opens the **Deepseek Co-Op** settings & task dashboard (also in Antigravity's sidebar and side pane `+` menu) with a one-click **Co-Op ON/OFF switch**, Executor model selector, DeepSeek API key auto-setup, `DSH_HOME` / `DSH_BIN` paths, and live task monitor.
- **`run_dsh_task`**: Synchronous single-step execution (respects the Co-Op ON/OFF switch).
- **`dispatch_dsh_task` + `get_dsh_task_status` + `cancel_dsh_task`**: Asynchronous execution for longer batches without hitting MCP timeouts.
- **Safety Patch**: [headless-safe.patch.yml](./resources/headless-safe.patch.yml) keeps `sandbox-policy` at `workspace-write` while setting `approval.policy: never`. The server also applies a dynamic runtime model patch for the selected Executor model.

## Workflow

### 1. Plan & Write Self-Contained Step Docs (Gemini)
1. Confirm the task is genuinely large or repetitive enough to justify delegation (and that Co-Op is switched ON).
2. Break the heavy work into cohesive steps under `docs/dsh-plan/` (e.g. `step-01.md`, `step-02.md`).
3. Make each step doc self-contained so the DeepSeek Executor can implement it without guessing:
   - Exact target file paths (new or existing)
   - Required interfaces, types, signatures, and behavior
   - Explicit out-of-scope / do-not-touch boundaries
   - Exact verification command(s) to run after editing

### 2. Delegate Implementation to DSH (Serial Execution)
Never edit the same files in Antigravity while DSH is running.

- **Medium batch (sync)**: Call `run_dsh_task` with `workspaceDir` and `task` (and optional `model` / `sessionId`).
- **Heavy / long batch (async)**: Call `dispatch_dsh_task` to get a `taskId`, then poll with `get_dsh_task_status` (or cancel with `cancel_dsh_task`).
- **If paused**: If DSH returns a paused message because the user turned off the Co-Op switch, do not retry; complete the task directly in Antigravity.

### 3. Review & Verify (Gemini)
1. After DSH finishes, inspect `git status` and `git diff` in the workspace.
2. Run the project's tests, typechecks, or linters to independently verify the step.
3. Fix minor polish issues directly in Antigravity; only re-dispatch to DSH if large rework is needed.
