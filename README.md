<p align="center">
  <img src="./assets/logo.svg" alt="Deepseek Co-Op Logo" width="96" height="96" />
</p>

<h1 align="center">Deepseek Co-Op</h1>

<p align="center">
  <strong>Orchestrator-style Antigravity plugin pairing Gemini (Planner &amp; Reviewer) with DeepSeek Harness (Executor)</strong>
</p>

<p align="center">
  <a href="https://github.com/TomJens/agy-deepseek-co-op/releases">
    <img src="https://img.shields.io/github/v/release/TomJens/agy-deepseek-co-op?style=flat-square&label=version&color=38bdf8" alt="version" />
  </a>
  <a href="https://github.com/TomJens/agy-deepseek-co-op/stargazers">
    <img src="https://img.shields.io/github/stars/TomJens/agy-deepseek-co-op?style=flat-square&color=f59e0b" alt="stars" />
  </a>
  <img src="https://img.shields.io/badge/node-%3E%3D18-22c55e?style=flat-square&logo=nodedotjs&logoColor=white" alt="node >= 18" />
  <img src="https://img.shields.io/badge/runtime%20deps-0-3b82f6?style=flat-square" alt="runtime deps 0" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-64748b?style=flat-square" alt="platform" />
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/TomJens/agy-deepseek-co-op?style=flat-square&color=22c55e" alt="license" />
  </a>
</p>

<p align="center">
  English · <a href="./README.zh-CN.md">简体中文</a> · <a href="#features">Features</a> · <a href="#installation">Quick Start</a> · <a href="#directory-structure">Directory Structure</a>
</p>

---

An Orchestrator-style Antigravity plugin pairing **Gemini (Planner & Reviewer)** with **DeepSeek Harness (Executor)**:

- **Selective Orchestrator Rule (`rules/AGENTS.md`)**: Gemini handles lightweight edits (1–2 files, small fixes, configs, docs) directly in Antigravity, and delegates **large multi-file implementations or repetitive/bulk coding** to DeepSeek via step specs (`docs/dsh-plan/step-*.md`), then reviews `git diff` and runs verification.
- **Built-in MCP App Settings & Task Dashboard**: Open **Deepseek Co-Op** from Antigravity's left sidebar or side pane `+` menu to toggle delegation **Active / Paused** in one click, switch UI language (`中文 / EN`), pick the DeepSeek Executor model (`deepseek-flash`, `deepseek-chat`, `deepseek-reasoner`, or custom model ID), auto-configure your DeepSeek API key, and monitor or cancel tasks with expandable output logs.
- **Sync & Async Delegation**: Includes `run_dsh_task` (sync) alongside `dispatch_dsh_task`, `get_dsh_task_status`, and `cancel_dsh_task` (async background execution to avoid MCP timeouts).

## Features

- **Zero external dependencies**: Pure Node.js standard library MCP server and self-contained MCP App HTML UI.
- **One-click pause switch**: Toggle Co-Op OFF in the panel header anytime; the MCP server enforces a hard guard and instructs Antigravity to handle tasks locally.
- **Dynamic model selection**: Applies a runtime `--patch` overlay for `agent-default-model` so model switches in the UI take effect immediately.
- **Auto-configuring API key input**: Paste your `sk-...` key in the UI to write `DEEPSEEK_API_KEY` into `<DSH_HOME>/.env` automatically, clear the input field, and display only a masked indicator.
- **Workspace-scoped safety**: Keeps `sandbox-policy` at `workspace-write` while setting `approval.policy: never`.
- **Isolated `DSH_HOME`**: Defaults to `~/.dsh-headless` so automated runs never clutter DSH Desktop's conversation list.

## Prerequisites

1. [Antigravity](https://antigravity.google/)
2. DeepSeek Harness (`dsh` CLI or DSH Desktop bundled CLI)
3. Node.js 18+
4. A DeepSeek API key

## Installation

1. Clone this repository:
   ```bash
   git clone https://github.com/TomJens/agy-deepseek-co-op.git
   cd agy-deepseek-co-op
   ```

2. Run the zero-dependency installer:
   ```bash
   node install.mjs
   ```

   Optional flags:
   ```bash
   node install.mjs --dsh-bin "D:\DSH Desktop\resources\runtime\cli\bin\dsh.cmd" --dsh-home "E:\dsh-headless" --model "deepseek-flash"
   ```

3. Configure your DeepSeek API key (either way):
   - **In-UI auto-setup (recommended)**: Open **Deepseek Co-Op** from the sidebar or side pane `+` menu and paste your `sk-...` key into the **DeepSeek API key** field. It automatically writes `DEEPSEEK_API_KEY` into `<DSH_HOME>/.env`, clears the input field, and shows a masked status indicator.
   - **Manual setup**: Create `~/.dsh-headless/.env` (or `<your-DSH_HOME>/.env`) with:
     ```env
     DEEPSEEK_API_KEY=sk-your-key-here
     ```

4. Open **Deepseek Co-Op** from the sidebar or side pane `+` menu to select your Executor model, toggle Co-Op ON/OFF, and start coding.

## Directory Structure

```text
agy-deepseek-co-op/
├── assets/
│   └── logo.svg
├── plugin.json
├── mcp_config.json
├── install.mjs
├── LICENSE
├── README.md
├── README.zh-CN.md
├── rules/
│   └── AGENTS.md
└── skills/
    └── dsh-delegate/
        ├── SKILL.md
        ├── resources/
        │   ├── headless-safe.patch.yml
        │   └── settings.html
        └── scripts/
            └── dsh-mcp-server.mjs
```
