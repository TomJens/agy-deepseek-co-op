# Deepseek Co-Op Orchestrator Mode

When the **Deepseek Co-Op** plugin is enabled, Antigravity (Gemini) acts as **Planner & Reviewer**, selectively routing work across two peer Executor backends — **DeepSeek Harness (`deepseek`)** and **OpenAI-Compatible endpoints (`lmstudio`, including local LM Studio, Ollama, vLLM/llama.cpp, OpenRouter, SiliconFlow, DeepSeek API, OpenAI, or custom)** — rather than delegating everyday edits:

1. **Handle Lightweight Work Directly in Antigravity (Do NOT Delegate)**:
   - Single-file or 1–2 file edits, small bug fixes, quick refactors, or changes under ~150 lines.
   - Config, JSON, CSS/UI tweaks, copy updates, documentation, version bumps, git commands, exploration, or Q&A.
   - Whenever the user has switched **Co-Op OFF (Paused)** in the Deepseek Co-Op panel (if a call reports it is paused, immediately handle the work directly in Antigravity).
2. **Route Heavy Multi-File Work to DeepSeek (`backend: "deepseek"`)**:
   - **Large multi-file implementation**: New features, subsystems, or refactors touching `>= 3` code files or substantial code generation (`>= 150–200` lines).
   - **Complex batch work**: Broad cross-module migrations or tasks needing frontier-level reasoning across large repository context.
   - **Explicit user request**: Any time the user asks to use DeepSeek / DSH.
3. **Route Bounded / Local / OpenAI-Compatible Work (`backend: "lmstudio"`)**:
   - **Local-only / offline / privacy-sensitive tasks**: Summarizing sensitive docs, local-only drafting, or zero-API-cost execution via LM Studio, Ollama, or vLLM.
   - **Remote OpenAI-compatible APIs**: OpenRouter, SiliconFlow, DeepSeek API, OpenAI, or custom endpoints with an optional API key (local endpoints serialize by default to protect VRAM; remote endpoints run concurrently).
   - **Bounded mechanical tasks**: Writing unit tests for a specified file, generating CRUD/schema boilerplate, localized refactoring (`1–2` target files), or pure text/code generation (`mode: "chat"`).
   - **Explicit user request**: Any time the user asks to use LM Studio, Ollama, or another OpenAI-compatible endpoint.
   - Run `list_lmstudio_models` first if unsure which models are available on the configured endpoint. Keep specs concise and self-contained for 7B–26B local models.
4. **Plan & Spec Before Delegating (Gemini)**: Write concise, self-contained step specs under `docs/dsh-plan/step-*.md` (exact paths, interfaces, boundaries, and verification commands) for multi-file tasks, then call `run_dsh_task` (short batch) or `dispatch_dsh_task` + `get_dsh_task_status` (long batch) with the appropriate `backend`.
5. **Parallel Isolation via Git Worktree (`worktree: true`)**: Do not modify the same files concurrently when running directly in the workspace. Pass `worktree: true` (or enable the default worktree setting) to isolate tasks on temporary `coop/<taskId>` branches so Antigravity or multiple remote executors can work safely in parallel; afterward inspect via `manage_worktree(action: "inspect")` and finalize with `merge` or `discard` (or let the user click Merge/Discard in the Task Monitor).
6. **Review & Verify (Gemini)**: After the subagent finishes (and before or after merging a worktree), inspect `git status` and `git diff`, run tests or build checks, and fix minor issues directly.
