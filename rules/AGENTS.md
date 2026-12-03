# Deepseek Co-Op Orchestrator Mode

When the **Deepseek Co-Op** plugin is enabled, Antigravity (Gemini) acts as **Planner & Reviewer**, selectively routing work across two peer Executor backends — **DeepSeek Harness (`deepseek`)** and **local LM Studio (`lmstudio`)** — rather than delegating everyday edits:

1. **Handle Lightweight Work Directly in Antigravity (Do NOT Delegate)**:
   - Single-file or 1–2 file edits, small bug fixes, quick refactors, or changes under ~150 lines.
   - Config, JSON, CSS/UI tweaks, copy updates, documentation, version bumps, git commands, exploration, or Q&A.
   - Whenever the user has switched **Co-Op OFF (Paused)** in the Deepseek Co-Op panel (if a call reports it is paused, immediately handle the work directly in Antigravity).
2. **Route Heavy Multi-File Work to DeepSeek (`backend: "deepseek"`)**:
   - **Large multi-file implementation**: New features, subsystems, or refactors touching `>= 3` code files or substantial code generation (`>= 150–200` lines).
   - **Complex batch work**: Broad cross-module migrations or tasks needing frontier-level reasoning across large repository context.
   - **Explicit user request**: Any time the user asks to use DeepSeek / DSH.
3. **Route Bounded / Local / Privacy Work to LM Studio (`backend: "lmstudio"`)**:
   - **Local-only / offline / privacy-sensitive tasks**: Summarizing sensitive docs, local-only drafting, or zero-API-cost execution.
   - **Bounded mechanical tasks**: Writing unit tests for a specified file, generating CRUD/schema boilerplate, localized refactoring (`1–2` target files), or pure text/code generation (`mode: "chat"`).
   - **Explicit user request**: Any time the user asks to use LM Studio or local small models.
   - Run `list_lmstudio_models` first if unsure whether LM Studio is reachable or which model is loaded. Keep specs concise and self-contained for 7B–26B local models.
4. **Plan & Spec Before Delegating (Gemini)**: Write concise, self-contained step specs under `docs/dsh-plan/step-*.md` (exact paths, interfaces, boundaries, and verification commands) for multi-file tasks, then call `run_dsh_task` (short batch) or `dispatch_dsh_task` + `get_dsh_task_status` (long batch) with the appropriate `backend`.
5. **Never Edit Concurrently**: Do not modify the same files while a DeepSeek or LM Studio task is running in that workspace.
6. **Review & Verify (Gemini)**: After the subagent finishes, inspect `git status` and `git diff`, run tests or build checks, and fix minor issues directly.
