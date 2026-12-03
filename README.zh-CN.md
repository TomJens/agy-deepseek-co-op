<p align="center">
  <img src="./assets/logo.svg" alt="Deepseek Co-Op Logo" width="96" height="96" />
</p>

<h1 align="center">Deepseek Co-Op</h1>

<p align="center">
  <strong>面向 Google Antigravity 的 Gemini 编排审查 + DeepSeek Harness / 本地 LM Studio 双后端协作插件</strong>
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

这是一个用于 **Antigravity (Gemini 编排与审查) + DeepSeek Harness / 本地 LM Studio (同级 Subagent 执行器)** 的 Orchestrator 风格 Antigravity 插件：

- **智能三方分流编排规则（`rules/AGENTS.md`）**：轻量日常改动（1–2 个文件、小 Bug 修复、配置、文档等）由 Antigravity 直接完成；**大型多文件开发/重构**委派给 DeepSeek Harness；**本地隐私文档处理、单测生成、样板代码或纯文本生成**可委派给本地 LM Studio 小模型，完成后由 Gemini 审查 `git diff` 并运行验收。
- **内置 MCP App 设置与统一任务面板**：在 Antigravity 左侧边栏或右侧辅助面板（`+` 菜单）即可打开 **Deepseek Co-Op** 界面，支持**一键启停开关**（已开启 / 已暂停）、**DeepSeek / LM Studio 后端切换**、**LM Studio 模型一键检测与下拉选择**、**中英双语切换**、DeepSeek API 密钥自动配置，以及同屏监控/取消 `dsh-*` 和 `lms-*` 任务并查看实时输出日志。
- **同步 + 异步双模式调度 + 按次指定后端**：提供 `run_dsh_task`（同步）、`dispatch_dsh_task` / `get_dsh_task_status` / `cancel_dsh_task`（异步后台执行）以及 `list_lmstudio_models`，支持每次调用时通过 `backend: "deepseek" | "lmstudio"` 与 `mode: "agent" | "chat"` 灵活路由。

## 核心特性

- **零第三方依赖**：纯 Node.js 标准库实现的 stdio MCP Server、原生 LM Studio 流式执行器与单文件 MCP App UI，无需 `npm install`。
- **同级 LM Studio 本地 Subagent（`lmstudio-runner.mjs`）**：直连本地 OpenAI 兼容接口（默认 `http://127.0.0.1:1234/v1`），提供两种执行模式：
  - **`agent` 模式**：专为 7B–26B 本地小模型优化的极简 5 工具沙箱循环（`list_files`、`read_file`、`write_file`、`edit_file`、`run_command`）。
  - **`chat` 模式**：无工具开销的纯流式文本/代码生成。
- **单卡显存串行队列**：默认开启本地串行队列（`queued` → `running`），防止多任务并发挤爆 16GB 显存，同时不阻塞云端 DeepSeek 任务。
- **一键暂停开关**：不用时在面板顶部一键关闭，后端 MCP Server 硬拦截 DeepSeek 与 LM Studio 调用，自动切回纯 Antigravity 模式。
- **动态模型切换与自动发现**：DSH 通过运行期 `--patch` 叠加层动态覆盖 `agent-default-model`；LM Studio 支持一键调用 `GET /v1/models` 检测已加载模型，留空则自动选用首个已加载模型。
- **工作区安全沙箱**：DSH 通过 [headless-safe.patch.yml](./skills/dsh-delegate/resources/headless-safe.patch.yml) 保持 `workspace-write` 沙箱；LM Studio 执行器在每一步文件读写前校验路径与软链接，严格限制在当前 `workspaceDir` 内。

## 前置条件

1. [Antigravity](https://antigravity.google/)
2. Node.js 18+
3. 任选或同时启用以下执行后端：
   - **DeepSeek Harness**：`dsh` CLI（或 `DSH Desktop` 自带 CLI）+ DeepSeek API Key
   - **LM Studio（本地）**：[LM Studio](https://lmstudio.ai/) 开启本地服务（默认 `http://127.0.0.1:1234/v1`）并加载好模型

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

   如需自定义 `dsh` 路径、默认后端或 LM Studio 地址：
   ```bash
   node install.mjs --dsh-bin "D:\DSH Desktop\resources\runtime\cli\bin\dsh.cmd" --dsh-home "E:\dsh-headless" --model "deepseek-flash" --backend "lmstudio" --lmstudio-url "http://127.0.0.1:1234/v1"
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
            ├── dsh-mcp-server.mjs
            └── lmstudio-runner.mjs
```
