<p align="center">
  <img src="./assets/logo.svg" alt="Deepseek Co-Op Logo" width="96" height="96" />
</p>

<h1 align="center">Deepseek Co-Op</h1>

<p align="center">
  <strong>Orchestrator-style Antigravity plugin pairing Gemini (Planner &amp; Reviewer) with DeepSeek Harness &amp; local LM Studio (Peer Subagent Executors)</strong>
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

An Orchestrator-style Antigravity plugin pairing **Gemini (Planner & Reviewer)** with two peer Subagent backends — **DeepSeek Harness (`dsh`)** and **local LM Studio**:

- **Selective 3-Way Orchestrator Rule (`rules/AGENTS.md`)**: Gemini handles lightweight edits (1–2 files, small fixes, configs, docs) directly in Antigravity, routes **large multi-file implementations** to DeepSeek, and routes **bounded local/privacy tasks** (unit tests, boilerplate, local summaries) to LM Studio, then reviews `git diff` and runs verification.
- **Built-in MCP App Settings & Unified Task Dashboard**: Open **Deepseek Co-Op** from Antigravity's left sidebar or side pane `+` menu to toggle delegation **Active / Paused** in one click, switch **DeepSeek (DSH) / LM Studio (Local)** backends, auto-detect loaded LM Studio models (`list_lmstudio_models`), switch UI language (`中文 / EN`), auto-configure your DeepSeek API key, and monitor or cancel both `dsh-*` and `lms-*` tasks with live streaming logs.
- **Sync & Async Delegation + Per-Call Routing**: Includes `run_dsh_task` (sync), `dispatch_dsh_task` / `get_dsh_task_status` / `cancel_dsh_task` (async background execution), and `list_lmstudio_models`, with optional per-call `backend: "deepseek" | "lmstudio"` and `mode: "agent" | "chat"` overrides.

## Features

- **Zero external dependencies**: Pure Node.js standard library MCP server, SSE LM Studio runner, and self-contained MCP App HTML UI.
- **Peer LM Studio Local Subagent (`lmstudio-runner.mjs`)**: Connects directly to LM Studio's OpenAI-compatible API (`http://127.0.0.1:1234/v1`) with two modes:
  - **`agent` mode**: Lightweight 5-tool workspace-sandboxed agent loop (`list_files`, `read_file`, `write_file`, `edit_file`, `run_command`) tailored for 7B–26B local models.
  - **`chat` mode**: Pure streaming generation with zero tool overhead.
- **Single-GPU Serial Queue**: Automatically queues concurrent local LM Studio dispatches (`queued` → `running`) to protect single-GPU VRAM (e.g. 16GB cards) from OOM crashes while keeping DeepSeek cloud tasks unblocked.
- **One-click pause switch**: Toggle Co-Op OFF in the panel header anytime; the MCP server enforces a hard guard across both backends and instructs Antigravity to handle tasks locally.
- **Dynamic model selection & auto-discovery**: Runtime `--patch` overlay for `dsh` models, plus one-click `GET /v1/models` detection and auto-first-model fallback for LM Studio.
- **Workspace-scoped safety**: Keeps `dsh` `sandbox-policy` at `workspace-write` (`approval.policy: never`), and enforces strict symlink-safe `workspaceDir` containment on every LM Studio tool call.

## Prerequisites

1. [Antigravity](https://antigravity.google/)
2. Node.js 18+
3. Either or both Executor backends:
   - **DeepSeek Harness**: `dsh` CLI (or `DSH Desktop` bundled CLI) + a DeepSeek API key
   - **LM Studio (Local)**: [LM Studio](https://lmstudio.ai/) with the local server enabled (default `http://127.0.0.1:1234/v1`) and a model loaded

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
   node install.mjs --dsh-bin "D:\DSH Desktop\resources\runtime\cli\bin\dsh.cmd" --dsh-home "E:\dsh-headless" --model "deepseek-flash" --backend "lmstudio" --lmstudio-url "http://127.0.0.1:1234/v1"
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
            ├── dsh-mcp-server.mjs
            └── lmstudio-runner.mjs
```
