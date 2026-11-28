# Deepseek Co-Op (Antigravity Plugin)

[中文](#中文) | [English](#english)

---

## 中文

这是一个用于 **Antigravity (Gemini 规划与审查) + DeepSeek Harness (DeepSeek Flash 编码执行)** 协同开发的 Antigravity 插件：

- **Antigravity (Gemini)**：负责探索代码库、设计总体架构、编写自包含的分步实现文档（`docs/dsh-plan/step-*.md`），并在每一步完成后检查 `git diff` 与运行测试进行验收。
- **DeepSeek Harness (`dsh headless`)**：通过零外部依赖的本地 MCP Server（`run_dsh_task` 工具），在指定项目工作区内严格按步骤文档编写并验证代码。

### 核心特性

- **零第三方依赖**：纯 Node.js 标准库实现的 stdio MCP Server（[dsh-mcp-server.mjs](./skills/dsh-delegate/scripts/dsh-mcp-server.mjs)），无需额外 `npm install`。
- **安全沙箱与免卡死补丁**：通过 [headless-safe.patch.yml](./skills/dsh-delegate/resources/headless-safe.patch.yml) 保持 `sandbox-policy` 为 `workspace-write`（仅允许修改当前项目目录），同时将 `approval.policy` 设为 `never`，避免无头模式执行命令时因等待交互审批而阻塞。
- **独立隔离的 `DSH_HOME`**：默认使用 `~/.dsh-headless`（可通过环境变量 `DSH_HOME` 自定义），不会把自动化派发记录混入 `DSH Desktop` 的桌面对话列表。
- **跨平台支持**：兼容 Windows（`dsh.cmd`）、macOS 与 Linux。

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

2. 运行零依赖安装脚本（自动将插件复制到 `~/.gemini/config/plugins/deepseek-co-op` 并写入适配本机的 `mcp_config.json` 绝对路径）：
   ```bash
   node install.mjs
   ```

   如果 `dsh` 不在系统 `PATH` 中，或你想自定义隔离的 `DSH_HOME` 目录，可以传入参数：
   ```bash
   # Windows 使用 DSH Desktop 自带 CLI 示例
   node install.mjs --dsh-bin "D:\DSH Desktop\resources\runtime\cli\bin\dsh.cmd" --dsh-home "E:\dsh-headless"
   ```

3. 在隔离的 `DSH_HOME` 目录中配置 DeepSeek API Key（推荐方式，无需写入全局系统环境变量）：
   - 在 `~/.dsh-headless/.env`（或你自定义的 `<DSH_HOME>/.env`）中写入：
     ```env
     DEEPSEEK_API_KEY=sk-your-key-here
     ```
   - 或者在 `mcp_config.json` 的 `env` 字段 / 系统环境变量中提供 `DEEPSEEK_API_KEY`。

4. 新开一个 Antigravity 对话（或在右上角 `... > MCP Servers` 刷新），即可直接这样触发：
   > *“使用 `dsh-delegate` 技能：帮我规划这个功能并拆成步骤文档，然后交给 DSH 实现并由你验收。”*

---

## English

An Antigravity plugin for **Gemini (Planner & Reviewer) + DeepSeek Harness (Executor)** collaboration:

- **Antigravity (Gemini)** explores the repository, designs the architecture, writes self-contained step specs (`docs/dsh-plan/step-*.md`), inspects `git diff`, and runs tests to verify each step.
- **DeepSeek Harness (`dsh headless`)** implements each step inside the workspace using a zero-dependency local MCP server (`run_dsh_task`) with isolated session storage and safe unattended permissions.

### Features

- **Zero external dependencies**: Pure Node.js standard library stdio MCP server ([dsh-mcp-server.mjs](./skills/dsh-delegate/scripts/dsh-mcp-server.mjs)).
- **Workspace-scoped safety**: Applies [headless-safe.patch.yml](./skills/dsh-delegate/resources/headless-safe.patch.yml), keeping `sandbox-policy` at `workspace-write` while setting `approval.policy: never` so headless runs never hang on interactive prompts.
- **Isolated `DSH_HOME`**: Defaults to `~/.dsh-headless` (overridable via `DSH_HOME`) so automated headless runs do not clutter your DSH Desktop session history.
- **Cross-platform**: Supports Windows (`dsh.cmd`), macOS, and Linux.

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

---

## Directory Structure / 目录结构

```text
agy-deepseek-co-op/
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
