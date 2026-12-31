<p align="center">
  <img src="./assets/logo.svg" alt="Deepseek Co-Op Logo" width="96" height="96" />
</p>

<h1 align="center">Deepseek Co-Op</h1>

<p align="center">
  <strong>Orchestrator-style Antigravity plugin that pairs Gemini (Planner and Reviewer) with DeepSeek Harness and OpenAI-compatible backends</strong>
</p>

<p align="center">
  <a href="https://github.com/TomJens/agy-deepseek-co-op/releases">
    <img src="https://img.shields.io/github/v/release/TomJens/agy-deepseek-co-op?style=flat-square&label=version&color=38bdf8" alt="version" />
  </a>
  <a href="https://github.com/TomJens/agy-deepseek-co-op/actions/workflows/test.yml">
    <img src="https://github.com/TomJens/agy-deepseek-co-op/actions/workflows/test.yml/badge.svg" alt="CI" />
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
  English · <a href="./README.zh-CN.md">简体中文</a> · <a href="#features">Features</a> · <a href="#mcp-tools">MCP Tools</a> · <a href="#installation">Quick Start</a> · <a href="#testing">Testing</a> · <a href="#directory-structure">Directory Structure</a>
</p>

---

Deepseek Co-Op is an Antigravity plugin for orchestrator-style development. It pairs **Gemini (Planner and Reviewer)** with two peer subagent backends: **DeepSeek Harness (`dsh`)** and **OpenAI-compatible endpoints** (LM Studio, Ollama, vLLM, llama.cpp, OpenRouter, SiliconFlow, DeepSeek API, OpenAI, and custom URLs).

- **3-Way Routing Rules ([`rules/AGENTS.md`](./rules/AGENTS.md))**: Antigravity edits small tasks directly (one or two files, minor fixes, configs, docs). DeepSeek Harness handles large multi-file features and refactors. OpenAI-compatible endpoints handle bounded tasks, local privacy workloads, and remote API subtasks. Gemini then inspects `git diff` and runs tests.
- **Built-in Dashboard ([`settings.html`](./skills/dsh-delegate/resources/settings.html))**: Open **Deepseek Co-Op** from the left sidebar or the side-pane `+` menu. You can switch delegation between Active and Paused, pick a backend and endpoint preset, refresh DSH and OpenAI-compatible model lists, save masked API keys, enable default Git worktree isolation, switch UI language (`中文 / EN`), read live task logs, cancel tasks, and merge or discard worktrees.
- **Sync, Async, and Worktree Workflows**: Model Context Protocol (MCP) tools support synchronous calls, background execution, per-call backend selection, and isolated Git branches (`coop/<taskId>`).

## Features

- **Zero runtime dependencies**: The stdio MCP server, OpenAI-compatible runner, Git worktree manager, and settings UI use only the Node.js standard library.
- **Dynamic DSH catalog ([`dsh-catalog-probe.mjs`](./skills/dsh-delegate/scripts/dsh-catalog-probe.mjs))**: The server probes active and configurable `dsh` providers and models through a runtime `--patch` file. It caches the catalog and populates the provider and model pickers in the dashboard.
- **Universal OpenAI-compatible backend ([`lmstudio-runner.mjs`](./skills/dsh-delegate/scripts/lmstudio-runner.mjs))**:
  - Built-in presets cover `LM Studio` (`http://127.0.0.1:1234/v1`), `Ollama` (`http://127.0.0.1:11434/v1`), `vLLM / llama.cpp` (`http://127.0.0.1:8000/v1`), `OpenRouter`, `SiliconFlow`, `DeepSeek API`, `OpenAI`, and `custom`.
  - Optional Bearer API keys save to `${PLUGIN_DATA}/.lmstudio.env`.
  - Offline localhost LM Studio endpoints can start automatically with `lms server start` when enabled.
  - **`agent` mode** gives a 5-tool loop (`list_files`, `read_file`, `write_file`, `edit_file`, `run_command`) built for 7B to 26B local models and remote models.
  - **`chat` mode** streams text or code output with no tool overhead.
- **Local serial queue and remote concurrency**: Local endpoints run one task at a time (`queued` to `running`) to protect single-GPU VRAM. Remote OpenAI-compatible endpoints run concurrently without blocking DeepSeek Harness tasks.
- **Git worktree isolation ([`git-worktree.mjs`](./skills/dsh-delegate/scripts/git-worktree.mjs))**: Pass `worktree: true` or turn on the default setting to isolate edits on a temporary `coop/<taskId>` branch under `${PLUGIN_DATA}/worktrees/`. Review changes with `manage_worktree` (`inspect`), then apply them with `merge` or remove them with `discard`.
- **One-click pause switch**: Turn Co-Op off in the dashboard header at any time. The MCP server blocks both backends and tells Antigravity to do the task directly.
- **Workspace containment**: DeepSeek Harness uses [`headless-safe.patch.yml`](./skills/dsh-delegate/resources/headless-safe.patch.yml) to keep `sandbox-policy` at `workspace-write` with `approval.policy: never`. The OpenAI-compatible runner checks every file path and symlink against the active `workspaceDir` or worktree root.

## MCP Tools

| Tool | Purpose |
| :--- | :--- |
| `open_coop_settings` | Opens the Deepseek Co-Op dashboard in Antigravity |
| `run_dsh_task` | Runs a task synchronously on `deepseek` or `lmstudio`, with optional `worktree: true` |
| `dispatch_dsh_task` | Starts a background task and returns a `dsh-*` or `lms-*` task ID |
| `get_dsh_task_status` | Reads status and output for one task, or lists recent tasks |
| `cancel_dsh_task` | Cancels a queued or running task |
| `manage_worktree` | Runs `inspect`, `merge`, or `discard` on a task worktree branch |
| `list_lmstudio_models` | Checks connectivity for the OpenAI-compatible endpoint and lists models |

## Prerequisites

1. [Antigravity](https://antigravity.google/)
2. Node.js 18 or newer
3. Git (required only when you use `worktree: true`)
4. One or both Executor backends:
   - **DeepSeek Harness**: `dsh` CLI (or the bundled `DSH Desktop` CLI) and a DeepSeek API key
   - **OpenAI-compatible endpoint**: [LM Studio](https://lmstudio.ai/), Ollama, vLLM, llama.cpp, or a remote API (OpenRouter, SiliconFlow, DeepSeek API, OpenAI, or custom)

## Installation

1. Clone this repository.
   ```bash
   git clone https://github.com/TomJens/agy-deepseek-co-op.git
   cd agy-deepseek-co-op
   ```

2. Run the installer. It copies the plugin to `~/.gemini/config/plugins/deepseek-co-op` and writes `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` into `mcp_config.json`.
   ```bash
   node install.mjs
   ```

   Optional flags configure default environment variables:
   ```bash
   node install.mjs --dsh-bin "D:\DSH Desktop\resources\runtime\cli\bin\dsh.cmd" --dsh-home "E:\dsh-headless" --model "deepseek-flash" --backend "lmstudio" --lmstudio-url "http://127.0.0.1:1234/v1" --lmstudio-model "your-model-id"
   ```

   Supported flags: `--dsh-bin`, `--dsh-home`, `--model`, `--backend`, `--lmstudio-url`, and `--lmstudio-model`.

3. Configure API keys as needed.
   - **DeepSeek API key (dashboard)**: Open **Deepseek Co-Op** and paste your `sk-...` key into **DeepSeek API key**. The server writes `DEEPSEEK_API_KEY` to `<DSH_HOME>/.env`, clears the input box, and displays a masked suffix.
   - **DeepSeek API key (manual)**: Add this line to `~/.dsh-headless/.env` (or your custom `<DSH_HOME>/.env`).
     ```env
     DEEPSEEK_API_KEY=sk-your-key-here
     ```
   - **OpenAI-compatible API key (optional)**: For remote APIs or protected servers, paste the Bearer key in the dashboard. The server saves `LMSTUDIO_API_KEY` in `${PLUGIN_DATA}/.lmstudio.env`.

4. Open **Deepseek Co-Op** from the sidebar or side-pane `+` menu, pick your backend and model, and start work.

## Testing

Run the end-to-end test suite with Node.js. It uses zero external dependencies and runs 6 tests covering path safety, MCP dispatch, LM Studio auto-start, DSH catalog probing, Git worktree isolation, and OpenAI-compatible presets and keys.

```bash
node --test test/coop-mcp.test.mjs
```

GitHub Actions runs this suite and `node --check install.mjs` on Ubuntu, macOS, and Windows with Node.js 20 and 22.

## Directory Structure

```text
agy-deepseek-co-op/
├── .github/
│   └── workflows/
│       └── test.yml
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
├── skills/
│   └── dsh-delegate/
│       ├── SKILL.md
│       ├── resources/
│       │   ├── headless-safe.patch.yml
│       │   └── settings.html
│       └── scripts/
│           ├── dsh-catalog-probe.mjs
│           ├── dsh-mcp-server.mjs
│           ├── git-worktree.mjs
│           └── lmstudio-runner.mjs
└── test/
    └── coop-mcp.test.mjs
```
