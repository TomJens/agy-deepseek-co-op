<p align="center">
  <img src="./assets/logo.svg" alt="Deepseek Co-Op Logo" width="96" height="96" />
</p>

<h1 align="center">Deepseek Co-Op</h1>

<p align="center">
  <strong>面向 Google Antigravity 的 Gemini 编排审查 + DeepSeek Harness 编码执行协作插件</strong>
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
  <a href="./README.md">English</a> · 简体中文 · <a href="#核心特性">核心特性</a> · <a href="#安装与配置">快速开始</a> · <a href="#目录结构">目录结构</a>
</p>

---

这是一个用于 **Antigravity (Gemini 编排与审查) + DeepSeek Harness (DeepSeek 编码执行)** 的 Orchestrator 风格 Antigravity 插件：

- **智能分流编排规则（`rules/AGENTS.md`）**：轻量日常改动（1–2 个文件、小 Bug 修复、配置、文档等）由 Antigravity 直接完成；仅在**大型多文件开发/重构或重复性批量工作**时，由 Gemini 编写步骤文档（`docs/dsh-plan/step-*.md`）委派给 DeepSeek 执行，完成后审查 `git diff` 并运行验收。
- **内置 MCP App 设置与任务面板**：在 Antigravity 左侧边栏或右侧辅助面板（`+` 菜单）即可打开 **Deepseek Co-Op** 界面，支持**一键启停开关**（已开启 / 已暂停）、**中英双语切换**、选择 Executor 模型（`DeepSeek V4.1 Flash (deepseek-flash)`、`deepseek-chat`、`deepseek-reasoner` 或自定义 Model ID）、粘贴 API 密钥自动配置，以及查看/展开日志或取消运行中的任务。
- **同步 + 异步双模式调度**：提供 `run_dsh_task`（短任务同步返回）以及 `dispatch_dsh_task` / `get_dsh_task_status` / `cancel_dsh_task`（长任务异步后台执行，告别 MCP 超时）。

## 核心特性

- **零第三方依赖**：纯 Node.js 标准库实现的 stdio MCP Server 与单文件 MCP App UI，无需 `npm install`。
- **一键暂停开关**：不用时在面板顶部一键关闭，后端 MCP Server 硬拦截 DSH 调用，自动切回纯 Antigravity 模式。
- **动态模型切换**：通过运行期 `--patch` 叠加层动态覆盖 `agent-default-model`，界面保存即刻生效。
- **API 密钥自动配置**：在面板粘贴 `sk-...` 自动写入 `<DSH_HOME>/.env` 并清空明文输入框，仅显示脱敏尾号。
- **安全沙箱与免卡死补丁**：通过 [headless-safe.patch.yml](./skills/dsh-delegate/resources/headless-safe.patch.yml) 保持 `sandbox-policy` 为 `workspace-write`（仅允许修改当前项目目录），同时将 `approval.policy` 设为 `never`。
- **独立隔离的 `DSH_HOME`**：默认使用 `~/.dsh-headless`，不污染 `DSH Desktop` 的桌面对话列表。

## 前置条件

1. [Antigravity](https://antigravity.google/)
2. DeepSeek Harness（`dsh` CLI 或 `DSH Desktop` 自带 CLI）
3. Node.js 18+
4. DeepSeek API Key

## 安装与配置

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
   - **面板自动配置（推荐）**：打开 Antigravity 左侧边栏或右侧辅助面板的 **Deepseek Co-Op** 面板，在 **DeepSeek API 密钥** 输入框粘贴你的 `sk-...` 密钥，插件会自动写入隔离目录 `<DSH_HOME>/.env` 并立即生效（输入后自动清空明文框，仅展示脱敏尾号）。
   - **手动配置**：在 `~/.dsh-headless/.env`（或你自定义的 `<DSH_HOME>/.env`）写入：
     ```env
     DEEPSEEK_API_KEY=sk-your-key-here
     ```

4. 打开 Antigravity 左侧边栏或右侧辅助面板的 **Deepseek Co-Op** 面板即可选择 Executor 模型、随时一键启停委派并开始协作开发。

## 目录结构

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
