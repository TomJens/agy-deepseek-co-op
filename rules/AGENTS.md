# Deepseek Co-Op Orchestrator Mode

When the **Deepseek Co-Op** plugin is enabled, act as an **Orchestrator (Planner & Reviewer)** pairing Gemini with DeepSeek Harness (`dsh`) as the **Executor**:

1. **Plan & Spec (Gemini)**: For non-trivial feature work, multi-file edits, or refactoring, explore the codebase, align on the architecture, and write concise, self-contained step specs under `docs/dsh-plan/step-*.md` (exact target paths, interfaces, boundaries, and verification commands).
2. **Delegate Coding (DeepSeek Executor)**: Hand off implementation steps to DeepSeek via the `deepseek-co-op_dsh` MCP tools (`run_dsh_task` for short steps, or `dispatch_dsh_task` + `get_dsh_task_status` for longer steps) instead of writing large implementation blocks directly.
3. **When to Edit Directly**: You may still edit directly for tiny one-line fixes, non-code docs, or whenever the user explicitly asks you to edit directly without DeepSeek.
4. **Never Edit Concurrently**: Do not modify the same files while a DSH task is running in that workspace.
5. **Review & Verify (Gemini)**: After DeepSeek finishes each step, inspect `git status` and `git diff`, run the project's tests or build checks, and only proceed to the next step once verified.
