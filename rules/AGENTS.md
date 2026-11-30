# Deepseek Co-Op Orchestrator Mode

When the **Deepseek Co-Op** plugin is enabled, use DeepSeek Harness (`dsh`) **selectively as a heavy-duty Executor** rather than for everyday edits:

1. **Handle Lightweight Work Directly in Antigravity (Do NOT Call DeepSeek)**:
   - Single-file or 1–2 file edits, small bug fixes, quick refactors, or changes under ~150 lines.
   - Config, JSON, CSS/UI tweaks, copy updates, documentation, version bumps, git commands, exploration, or Q&A.
   - Anything where writing a step spec and launching `dsh headless` adds more overhead than editing directly.
   - Whenever the user has switched **Co-Op OFF (Paused)** in the Deepseek Co-Op panel (if a DSH call reports it is paused, immediately handle the work directly in Antigravity).
2. **Delegate to DeepSeek ONLY for Large or Repetitive Work**:
   - **Large multi-file implementation**: New features, subsystems, or refactors touching `>= 3` code files or substantial code generation (`>= 150–200` lines).
   - **Repetitive / bulk work**: Batch migrations, boilerplate scaffolding, converting many similar components/files, writing large test suites, or repetitive multi-file updates.
   - **Explicit user request**: Any time the user explicitly asks to delegate to DeepSeek / DSH.
3. **Plan & Spec Before Delegating (Gemini)**: For delegated heavy/repetitive tasks, write concise, self-contained step specs under `docs/dsh-plan/step-*.md` (exact paths, interfaces, boundaries, and verification commands), then call `run_dsh_task` (short batch) or `dispatch_dsh_task` + `get_dsh_task_status` (long batch).
4. **Never Edit Concurrently**: Do not modify the same files while a DSH task is running in that workspace.
5. **Review & Verify (Gemini)**: After DeepSeek finishes, inspect `git status` and `git diff`, run tests or build checks, and fix minor issues directly.
