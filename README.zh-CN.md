<p align="center">
  <img src="./assets/logo.svg" alt="Deepseek Co-Op Logo" width="96" height="96" />
</p>

<h1 align="center">Deepseek Co-Op</h1>

<p align="center">
  <strong>面向 Google Antigravity 的编排插件，由 Gemini 负责规划和审查，DeepSeek Harness 与通用 OpenAI 兼容端点负责执行</strong>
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
  <a href="./README.md">English</a> · 简体中文 · <a href="#核心特性">核心特性</a> · <a href="#mcp-工具">MCP 工具</a> · <a href="#安装与配置">快速开始</a> · <a href="#测试">测试</a> · <a href="#目录结构">目录结构</a>
</p>

---

Deepseek Co-Op 是一个面向 Google Antigravity 的编排插件。插件让 **Gemini（规划与审查）** 协作调度两个同级子智能体后端：**DeepSeek Harness（`dsh`）** 与 **通用 OpenAI 兼容端点**（LM Studio、Ollama、vLLM、llama.cpp、OpenRouter、SiliconFlow、DeepSeek API、OpenAI 及自定义地址）。

- **三方分流编排规则（[`rules/AGENTS.md`](./rules/AGENTS.md)）**：Antigravity 直接处理轻量改动（1 到 2 个文件、小 Bug 修复、配置或文档）。DeepSeek Harness 处理大型多文件开发与重构。OpenAI 兼容端点处理边界明确的子任务、本地隐私任务或远程 API 任务。完成后由 Gemini 检查 `git diff` 并运行测试。
- **内置设置与任务面板（[`settings.html`](./skills/dsh-delegate/resources/settings.html)）**：在 Antigravity 左侧边栏或右侧辅助面板 `+` 菜单打开 **Deepseek Co-Op**。面板支持启停总开关（已开启 / 已暂停）、后端与端点预设切换、DSH 与 OpenAI 兼容模型探测、脱敏 API 密钥配置、默认 Git Worktree 开关、中英双语切换、实时日志查看、取消任务以及 Worktree 合并或丢弃。
- **同步、异步与 Worktree 隔离流程**：MCP（Model Context Protocol，模型上下文协议）工具支持同步执行、后台异步执行、按次指定后端以及在临时分支 `coop/<taskId>` 中隔离改动。

## 核心特性

- **零运行时依赖**：MCP 服务、OpenAI 兼容执行器、Git Worktree 管理器与设置面板全部只使用 Node.js 标准库，无需执行 `npm install`。
- **动态 DSH 目录探测（[`dsh-catalog-probe.mjs`](./skills/dsh-delegate/scripts/dsh-catalog-probe.mjs)）**：MCP 服务通过运行期 `--patch` 文件探测已启用与可配置的 `dsh` Provider 和模型列表。服务缓存探测结果，并填充面板中的 Provider 与模型下拉框。
- **通用 OpenAI 兼容后端（[`lmstudio-runner.mjs`](./skills/dsh-delegate/scripts/lmstudio-runner.mjs)）**：
  - 内置预设覆盖 `LM Studio`（`http://127.0.0.1:1234/v1`）、`Ollama`（`http://127.0.0.1:11434/v1`）、`vLLM / llama.cpp`（`http://127.0.0.1:8000/v1`）、`OpenRouter`、`SiliconFlow`、`DeepSeek API`、`OpenAI` 与 `custom`。
  - 可选的 Bearer API 密钥写入 `${PLUGIN_DATA}/.lmstudio.env`。
  - 开启自动启动后，若本地 LM Studio 离线，执行器会调用 `lms server start` 拉起服务。
  - **`agent` 模式**：提供 5 个工作区沙箱工具（`list_files`、`read_file`、`write_file`、`edit_file`、`run_command`），适配 7B 到 26B 本地模型和远程模型。
  - **`chat` 模式**：只做流式文本或代码生成，不附带工具调用开销。
- **本地串行队列与远程并发**：本地端点按 `queued` 到 `running` 顺序单任务执行，防止并发请求耗尽单卡显存。远程 OpenAI 兼容端点支持并发执行，不阻塞 DeepSeek Harness 任务。
- **Git Worktree 隔离（[`git-worktree.mjs`](./skills/dsh-delegate/scripts/git-worktree.mjs)）**：调用时传入 `worktree: true`，或在面板开启默认开关，执行器会在 `${PLUGIN_DATA}/worktrees/` 下创建临时分支 `coop/<taskId>`。先用 `manage_worktree` 的 `inspect` 查看差异，再执行 `merge` 合并或 `discard` 丢弃。
- **一键暂停开关**：在面板顶部关闭开关后，MCP 服务直接拦截两个后端的调用，并提示 Antigravity 改为本地直接处理。
- **工作区路径隔离**：DeepSeek Harness 通过 [`headless-safe.patch.yml`](./skills/dsh-delegate/resources/headless-safe.patch.yml) 将 `sandbox-policy` 保持在 `workspace-write`，并设置 `approval.policy: never`。OpenAI 兼容执行器在每次读写前检查路径与软链接，把操作限制在当前 `workspaceDir` 或 Worktree 目录内。

## MCP 工具

| 工具名称 | 作用 |
| :--- | :--- |
| `open_coop_settings` | 打开 Deepseek Co-Op 设置与任务面板 |
| `run_dsh_task` | 在 `deepseek` 或 `lmstudio` 后端同步执行任务，支持 `worktree: true` |
| `dispatch_dsh_task` | 在后台启动任务，并立即返回 `dsh-*` 或 `lms-*` 任务 ID |
| `get_dsh_task_status` | 查询单个任务状态与输出，或省略 ID 列出近期任务 |
| `cancel_dsh_task` | 取消排队中或运行中的任务 |
| `manage_worktree` | 对任务 Worktree 分支执行 `inspect`、`merge` 或 `discard` |
| `list_lmstudio_models` | 检查 OpenAI 兼容端点连通性，并返回可用模型列表 |

## 前置条件

1. [Antigravity](https://antigravity.google/)
2. Node.js 18 或更高版本
3. Git（仅在使用 `worktree: true` 隔离模式时需要）
4. 任选或同时准备以下执行后端：
   - **DeepSeek Harness**：`dsh` CLI（或 `DSH Desktop` 自带 CLI）以及 DeepSeek API 密钥
   - **OpenAI 兼容端点**：[LM Studio](https://lmstudio.ai/)、Ollama、vLLM、llama.cpp 或远程 API（OpenRouter、SiliconFlow、DeepSeek API、OpenAI 或自定义地址）

## 安装与配置

1. 克隆本仓库并进入目录。
   ```bash
   git clone https://github.com/TomJens/agy-deepseek-co-op.git
   cd agy-deepseek-co-op
   ```

2. 运行安装脚本。脚本会把插件复制到 `~/.gemini/config/plugins/deepseek-co-op`，并把 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` 写入 `mcp_config.json`。
   ```bash
   node install.mjs
   ```

   如需预设默认环境变量，可以附带可选参数：
   ```bash
   node install.mjs --dsh-bin "D:\DSH Desktop\resources\runtime\cli\bin\dsh.cmd" --dsh-home "E:\dsh-headless" --model "deepseek-flash" --backend "lmstudio" --lmstudio-url "http://127.0.0.1:1234/v1" --lmstudio-model "your-model-id"
   ```

   支持的参数：`--dsh-bin`、`--dsh-home`、`--model`、`--backend`、`--lmstudio-url`、`--lmstudio-model`。

3. 按需配置 API 密钥。
   - **DeepSeek API 密钥（面板配置）**：打开 **Deepseek Co-Op** 面板，在 **DeepSeek API 密钥** 输入框粘贴 `sk-...` 密钥。服务会把 `DEEPSEEK_API_KEY` 写入 `<DSH_HOME>/.env`，清空明文框并只展示脱敏尾号。
   - **DeepSeek API 密钥（手动配置）**：在 `~/.dsh-headless/.env`（或自定义的 `<DSH_HOME>/.env`）写入以下内容。
     ```env
     DEEPSEEK_API_KEY=sk-your-key-here
     ```
   - **OpenAI 兼容 API 密钥（可选）**：接入远程 API 或需要鉴权的服务时，在面板粘贴 Bearer 密钥。服务会把 `LMSTUDIO_API_KEY` 写入 `${PLUGIN_DATA}/.lmstudio.env`。

4. 在 Antigravity 左侧边栏或右侧辅助面板 `+` 菜单打开 **Deepseek Co-Op**，选择后端与模型后即可开始协作。

## 测试

运行零外部依赖的端到端测试套件。测试共 6 条用例，覆盖路径沙箱、MCP 任务调度、LM Studio 自动启动、DSH 目录探测、Git Worktree 隔离以及 OpenAI 兼容预设与密钥持久化。

```bash
node --test test/coop-mcp.test.mjs
```

GitHub Actions 会在 Ubuntu、macOS 和 Windows 三个平台使用 Node.js 20 与 22 自动运行 `node --check install.mjs` 和该测试套件。

## 目录结构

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
