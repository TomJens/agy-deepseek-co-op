<p align="center">
  <img src="./assets/logo.svg" alt="Deepseek Co-Op Logo" width="96" height="96" />
</p>

# Deepseek Co-Op (Antigravity Plugin v0.1.5)

[中文](#中文) | [English](#english)

---

## 中文

这是一个用于 **Antigravity (Gemini 编排与审查) + DeepSeek Harness (DeepSeek 编码执行)** 的 Orchestrator 风格 Antigravity 插件：

- **常驻 Orchestrator 规则（`rules/AGENTS.md`）**：开启插件后自动生效，让 Gemini 负责需求拆解、架构规划、步骤文档编写以及 `git diff` 与测试验收，自动将具体编码任务委派给 DeepSeek。
- **内置 MCP App 设置与任务面板**：在 Antigravity 左侧边栏或右侧辅助面板（`+` 菜单）即可打开 **Deepseek Co-Op** 界面，直接选择 Executor 模型（如 `DeepSeek V4.1 Flash (deepseek-flash)`、`deepseek-chat`、`deepseek-reasoner` 或自定义 Model ID）、配置隔离目录并查看/取消运行中的任务。
- **同步 + 异步双模式调度**：提供 `run_dsh_task`（短任务同步返回）以及 `dispatch_dsh_task` / `get_dsh_task_status` / `cancel_dsh_task`（长任务异步后台执行，告别 MCP 超时）。

### 核心特性

- **零第三方依赖**：纯 Node.js 标准库实现的 stdio MCP Server 与单文件 MCP App UI，无需 `npm install`。
- **动态模型切换**：通过运行期 `--patch` 叠加层动态覆盖 `agent-default-model`，界面保存即刻生效。
- **安全沙箱与免卡死补丁**：通过 [headless-safe.patch.yml](./skills/dsh-delegate/resources/headless-safe.patch.yml) 保持 `sandbox-policy` 为 `workspace-write`（仅允许修改当前项目目录），同时将 `approval.policy` 设为 `never`。
- **独立隔离的 `DSH_HOME`**：默认使用 `~/.dsh-headless`，不污染 `DSH Desktop` 的桌面对话列表。

### 前置条件

1. [Antigravity](https://antigravity.google/)
2. DeepSeek Harness（`dsh` CLI 或 `DSH Desktop` 自带 CLI）
3. Node.js 18+
4. DeepSeek API Key

### 安装与配置

1. 克隆本仓库：
   ```bash
   git clone https://github.com/TomJens/agy-deepseek-co-op.git
   cd agy-deepseek-co-op
   ```

2. 运行零依赖安装脚本（自动安装到 `~/.gemini/config/plugins/deepseek-co-op` 并配置 `${PLUGIN_ROOT}` / `${PLUGIN_DATA}`）：
   ```bash
   node install.mjs
   ```

   如需自定义 `dsh` 路径、隔离目录或默认模型：
   ```bash
   node install.mjs --dsh-bin "D:\DSH Desktop\resources\runtime\cli\bin\dsh.cmd" --dsh-home "E:\dsh-headless" --model "deepseek-flash"
   ```

3. 配置 DeepSeek API Key（两种方式任选其一）：
   - **面板自动配置（推荐）**：打开 Antigravity 左侧边栏或右侧辅助面板的 **Deepseek Co-Op** 面板，在 **DeepSeek API key** 输入框粘贴你的 `sk-...` 密钥，插件会自动写入隔离目录 `<DSH_HOME>/.env` 并立即生效（输入后自动清空明文框，仅展示脱敏尾号）。
   - **手动配置**：在 `~/.dsh-headless/.env`（或你自定义的 `<DSH_HOME>/.env`）写入：
     ```env
     DEEPSEEK_API_KEY=sk-your-key-here
     ```

4. 打开 Antigravity 左侧边栏或右侧辅助面板的 **Deepseek Co-Op** 面板即可选择 Executor 模型，开启插件后对话会自动进入 Gemini 规划 + DeepSeek 执行模式。

---

## English

An Orchestrator-style Antigravity plugin pairing **Gemini (Planner & Reviewer)** with **DeepSeek Harness (Executor)**:

- **Always-on Orchestrator Rule (`rules/AGENTS.md`)**: Active whenever the plugin is enabled—Gemini handles exploration, architecture, step specs (`docs/dsh-plan/step-*.md`), `git diff` review, and test verification, while automatically delegating coding steps to DeepSeek.
- **Built-in MCP App Settings & Task Dashboard**: Open **Deepseek Co-Op** from Antigravity's left sidebar or side pane `+` menu to pick the DeepSeek Executor model (`deepseek-flash`, `deepseek-chat`, `deepseek-reasoner`, or a custom model ID), configure `DSH_HOME` / `DSH_BIN`, and monitor or cancel tasks.
- **Sync & Async Delegation**: Includes `run_dsh_task` (sync) alongside `dispatch_dsh_task`, `get_dsh_task_status`, and `cancel_dsh_task` (async background execution to avoid MCP timeouts).

### Features

- **Zero external dependencies**: Pure Node.js standard library MCP server and self-contained MCP App HTML UI.
- **Dynamic model selection**: Applies a runtime `--patch` overlay for `agent-default-model` so model switches in the UI take effect immediately.
- **Workspace-scoped safety**: Keeps `sandbox-policy` at `workspace-write` while setting `approval.policy: never`.
- **Isolated `DSH_HOME`**: Defaults to `~/.dsh-headless` so automated runs never clutter DSH Desktop's conversation list.

### Prerequisites

1. [Antigravity](https://antigravity.google/)
2. DeepSeek Harness (`dsh` CLI or DSH Desktop bundled CLI)
3. Node.js 18+
4. A DeepSeek API key

### Installation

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

4. Open **Deepseek Co-Op** from the sidebar or side pane `+` menu to select your Executor model and start coding.

---

## Directory Structure / 目录结构

```text
agy-deepseek-co-op/
├── assets/
│   └── logo.svg
├── plugin.json
├── mcp_config.json
├── install.mjs
├── LICENSE
├── README.md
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
