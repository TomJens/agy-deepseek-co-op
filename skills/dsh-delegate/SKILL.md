---
name: dsh-delegate
description: >-
  Plan architecture and step-by-step implementation specs in Antigravity (Gemini),
  then delegate code implementation to DeepSeek Harness (dsh headless / deepseek-flash)
  via sync or async MCP tools and review/verify the results. Use when the user asks to
  plan with Gemini and hand off coding or implementation steps to DSH or DeepSeek.
---

# Gemini Planner + DeepSeek Harness (DSH) Executor

Use this workflow when splitting work between **Antigravity (Orchestrator: planning, specs, review, verification)** and **DeepSeek Harness (`dsh headless`, Executor: code implementation)**.

## Tools & Settings UI (`deepseek-co-op_dsh` MCP)

- **`open_coop_settings`**: Opens the **Deepseek Co-Op** interactive settings & task dashboard (also available from Antigravity's sidebar and side pane `+` menu) to select the Executor model (e.g. `deepseek-flash`, `deepseek-reasoner`), configure `DSH_HOME` / `DSH_BIN`, and monitor tasks.
- **`run_dsh_task`**: Synchronous single-step execution (best for short 1–3 file steps).
- **`dispatch_dsh_task` + `get_dsh_task_status` + `cancel_dsh_task`**: Asynchronous execution for longer steps without hitting MCP timeouts.
- **Safety Patch**: [headless-safe.patch.yml](./resources/headless-safe.patch.yml) keeps `sandbox-policy` at `workspace-write` while setting `approval.policy: never`. The server also applies a dynamic runtime model patch for the selected Executor model.

## Workflow

### 1. Plan & Write Self-Contained Step Docs (Gemini)
1. Explore the codebase and align with the user on the overall architecture.
2. Break the work into small, sequential steps (typically 1–3 files or one cohesive module per step) under `docs/dsh-plan/` (e.g. `step-01.md`, `step-02.md`).
3. Make each step doc self-contained so the DeepSeek Executor can implement it without guessing:
   - Exact target file paths (new or existing)
   - Required interfaces, types, signatures, and behavior
   - Explicit out-of-scope / do-not-touch boundaries
   - Exact verification command(s) to run after editing

### 2. Delegate Implementation to DSH (Serial Execution)
Never edit the same files in Antigravity while DSH is running.

- **Short step (sync)**: Call `run_dsh_task` with `workspaceDir` and `task` (and optional `model` / `sessionId`).
- **Longer step (async)**: Call `dispatch_dsh_task` to get a `taskId`, then check progress with `get_dsh_task_status` (or cancel with `cancel_dsh_task`).
- **Fallback (CLI)** if the MCP server is unavailable:
  Run `dsh headless --patch <path-to-headless-safe.patch.yml> "<task>"` from the target project root with `DSH_HOME` pointed to your isolated headless directory.

### 3. Review & Verify (Gemini)
1. After DSH finishes, inspect `git status` and `git diff` in the workspace.
2. Run the project's tests, typechecks, or linters to independently verify the step.
3. If there are defects, send a targeted fixup prompt (optionally passing `sessionId`) or resolve minor issues, then proceed to the next step.
