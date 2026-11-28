# Deepseek Co-Op (Antigravity Plugin)

An Antigravity plugin for **Gemini (Planner & Reviewer) + DeepSeek Harness (Executor)** collaboration:

- **Antigravity (Gemini)** explores the repository, designs the architecture, writes self-contained step specs (`docs/dsh-plan/step-*.md`), inspects `git diff`, and runs tests to verify each step.
- **DeepSeek Harness (`dsh headless`)** implements each step inside the workspace using a zero-dependency local MCP server (`run_dsh_task`) with isolated session storage and safe unattended permissions.

## Features

- **Zero external dependencies**: Pure Node.js standard library MCP server (`dsh-mcp-server.mjs`).
- **Workspace-scoped safety**: Applies [headless-safe.patch.yml](./skills/dsh-delegate/resources/headless-safe.patch.yml), keeping `sandbox-policy` at `workspace-write` while setting `approval.policy: never` so headless runs never hang on interactive prompts.
- **Isolated `DSH_HOME`**: Defaults to `~/.dsh-headless` so automated headless runs do not clutter your DSH Desktop session history.
- **Cross-platform**: Supports Windows (`dsh.cmd`), macOS, and Linux.

## Prerequisites

1. [Antigravity](https://antigravity.google/)
2. [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) (CLI or DSH Desktop bundled CLI)
3. Node.js 18+
4. A DeepSeek API key

## Installation

1. Clone this repository:
   ```bash
   git clone https://github.com/TomJens/agy-deepseek-co-op.git
   cd agy-deepseek-co-op
   ```

2. Run the zero-dependency installer (copies the plugin to `~/.gemini/config/plugins/deepseek-co-op` and writes your local absolute paths into `mcp_config.json`):
   ```bash
   node install.mjs
   ```

   Optional flags if `dsh` is not on your `PATH` or you want a custom isolated `DSH_HOME`:
   ```bash
   # Windows example with DSH Desktop bundled CLI
   node install.mjs --dsh-bin "D:\DSH Desktop\resources\runtime\cli\bin\dsh.cmd" --dsh-home "E:\dsh-headless"
   ```

3. Configure your DeepSeek API key in the isolated `DSH_HOME` directory (recommended, avoids putting keys in global environment variables):
   - Create `~/.dsh-headless/.env` (or `<your-DSH_HOME>/.env`) with:
     ```env
     DEEPSEEK_API_KEY=sk-your-key-here
     ```
   - Alternatively, expose `DEEPSEEK_API_KEY` in the MCP server's `env` or your shell environment.

4. Start a new Antigravity conversation (or refresh MCP servers via `... > MCP Servers`) and prompt:
   > *"Use `dsh-delegate` to plan this feature, split it into step docs, and delegate coding to DSH."*

## Directory Structure

```text
deepseek-co-op/
├── plugin.json
├── mcp_config.json
├── install.mjs
├── LICENSE
├── README.md
└── skills/
    └── dsh-delegate/
        ├── SKILL.md
        ├── resources/
        │   └── headless-safe.patch.yml
        └── scripts/
            └── dsh-mcp-server.mjs
```
