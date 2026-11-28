---
name: dsh-delegate
description: >-
  Plan architecture and step-by-step implementation specs in Antigravity (Gemini),
  then delegate code implementation to DeepSeek Harness (dsh headless / deepseek-flash)
  and review/verify the results. Use when the user asks to plan with Gemini and
  hand off coding or implementation steps to DSH or DeepSeek.
---

# Gemini Planner + DeepSeek Harness (DSH) Executor

Use this workflow when splitting work between **Antigravity (planning, specs, review, verification)** and **DeepSeek Harness (`dsh headless`, code implementation)**.

## Environment & Safety Configuration

- **Preferred Execution Channel (MCP)**: `dsh` MCP server (`run_dsh_task` tool) bundled in the `deepseek-co-op` plugin ([dsh-mcp-server.mjs](./scripts/dsh-mcp-server.mjs)).
  - Runs `dsh headless` inside `workspaceDir` using an isolated `DSH_HOME` (defaults to `~/.dsh-headless`, configurable via `DSH_HOME` env) and applies `headless-safe.patch.yml`.
- **Fallback CLI**: `dsh` (or custom path configured in `DSH_BIN`).
- **Safe Headless Patch**: [headless-safe.patch.yml](./resources/headless-safe.patch.yml)
  - Keeps `sandbox-policy` at `workspace-write` (restricts writes to the current working directory).
  - Sets `approval.policy` to `never` and registers `workspace-write-auto` so non-interactive `dsh headless` runs do not hang on approval prompts.

## Workflow

### 1. Plan & Write Self-Contained Step Docs (Gemini)
1. Explore the codebase and align with the user on the overall architecture.
2. Break the work into small, sequential steps (typically 1–3 files or one cohesive module per step) under a workspace folder such as `docs/dsh-plan/` (e.g. `step-01.md`, `step-02.md`).
3. Make each step doc self-contained so DeepSeek Flash can implement it without guessing:
   - Exact target file paths (new or existing)
   - Required interfaces, types, signatures, and behavior
   - Explicit out-of-scope / do-not-touch boundaries
   - Exact verification command(s) to run after editing

### 2. Delegate Implementation to DSH (Serial Execution)
Never edit the same files in Antigravity while DSH is running.

- **Preferred (MCP tool)**: Call `run_dsh_task` on the `dsh` MCP server (via `call_mcp_tool` if lazy-loaded) with:
  - `workspaceDir`: absolute path to the target project root
  - `task`: `"Please read and implement docs/dsh-plan/step-01.md strictly, run the verification command(s) listed in it, and summarize the modified files and results."`
  - Optional: `sessionId` (to resume a session), `jsonEvents: true` (to inspect JSON event stream)

- **Fallback (CLI)** if the `dsh` MCP server is unavailable:
  Run `dsh headless --patch <path-to-headless-safe.patch.yml> "<task>"` from the target project root with `DSH_HOME` pointed to your isolated headless directory (e.g. `~/.dsh-headless`).

### 3. Review & Verify (Gemini)
1. After `run_dsh_task` (or `dsh`) finishes, inspect `git status` and `git diff` in the workspace.
2. Run the project's tests, typechecks, or linters to independently verify the step.
3. If there are defects, either send a targeted fixup prompt to `run_dsh_task` (or `--session-id`) or resolve minor issues, then proceed to the next step.
