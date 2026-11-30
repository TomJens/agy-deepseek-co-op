import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PATCH_PATH = path.resolve(__dirname, "../resources/headless-safe.patch.yml");
const SETTINGS_HTML_PATH = path.resolve(__dirname, "../resources/settings.html");
const APP_URI = "ui://dsh-coop/settings.html";

function parseDataDir(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--data-dir=")) {
      const val = arg.slice("--data-dir=".length).trim();
      if (val && !val.includes("${PLUGIN_DATA}")) return val;
    } else if (arg === "--data-dir" && argv[i + 1]) {
      const val = argv[i + 1].trim();
      if (val && !val.includes("${PLUGIN_DATA}")) return val;
    }
  }
  return path.join(os.homedir(), ".gemini", "config", "plugins", "deepseek-co-op", ".data");
}

const DATA_DIR = parseDataDir(process.argv.slice(2));
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

function normalizeLanguage(val) {
  if (val === "zh" || val === "en") return val;
  return "";
}

function defaultSettings() {
  return {
    enabled: process.env.DSH_COOP_ENABLED === "false" ? false : true,
    model: process.env.DSH_MODEL?.trim() || "deepseek-flash",
    provider: process.env.DSH_PROVIDER?.trim() || "deepseek-official",
    dshBin: process.env.DSH_BIN?.trim() || "dsh",
    dshHome: process.env.DSH_HOME?.trim() || path.join(os.homedir(), ".dsh-headless"),
    timeoutSeconds: Number(process.env.DSH_TIMEOUT_SECONDS) || 300,
    language: normalizeLanguage(process.env.DSH_UI_LANG?.trim()),
  };
}

function loadSettings() {
  const defaults = defaultSettings();
  try {
    const raw = fs.readFileSync(SETTINGS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : defaults.enabled,
      model: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : defaults.model,
      provider:
        typeof parsed.provider === "string" && parsed.provider.trim() ? parsed.provider.trim() : defaults.provider,
      dshBin: typeof parsed.dshBin === "string" && parsed.dshBin.trim() ? parsed.dshBin.trim() : defaults.dshBin,
      dshHome: typeof parsed.dshHome === "string" && parsed.dshHome.trim() ? parsed.dshHome.trim() : defaults.dshHome,
      timeoutSeconds:
        Number.isFinite(Number(parsed.timeoutSeconds)) && Number(parsed.timeoutSeconds) >= 30
          ? Math.min(1800, Math.round(Number(parsed.timeoutSeconds)))
          : defaults.timeoutSeconds,
      language: normalizeLanguage(parsed.language) || defaults.language,
    };
  } catch {
    return defaults;
  }
}

function saveSettings(patch) {
  const current = loadSettings();
  const next = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    model: typeof patch.model === "string" && patch.model.trim() ? patch.model.trim() : current.model,
    provider: typeof patch.provider === "string" && patch.provider.trim() ? patch.provider.trim() : current.provider,
    dshBin: typeof patch.dshBin === "string" && patch.dshBin.trim() ? patch.dshBin.trim() : current.dshBin,
    dshHome: typeof patch.dshHome === "string" && patch.dshHome.trim() ? patch.dshHome.trim() : current.dshHome,
    timeoutSeconds:
      Number.isFinite(Number(patch.timeoutSeconds)) && Number(patch.timeoutSeconds) >= 30
        ? Math.min(1800, Math.round(Number(patch.timeoutSeconds)))
        : current.timeoutSeconds,
    language: normalizeLanguage(patch.language) || current.language,
  };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

function writeModelPatch(provider, model) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const safeName = `${provider}-${model}`.replace(/[^a-zA-Z0-9._-]/g, "_");
  const patchFile = path.join(DATA_DIR, `model-${safeName}.patch.yml`);
  const content = [
    "- id: agent-default-model",
    "  config:",
    `    provider: ${JSON.stringify(provider)}`,
    `    model: ${JSON.stringify(model)}`,
    "",
  ].join("\n");
  fs.writeFileSync(patchFile, content, "utf8");
  return patchFile;
}

function readDotEnvApiKey(dshHome) {
  try {
    const content = fs.readFileSync(path.join(dshHome, ".env"), "utf8");
    const match = content.match(/^\s*DEEPSEEK_API_KEY\s*=\s*(.+?)\s*$/m);
    if (!match) return "";
    return match[1].replace(/^["']|["']$/g, "").trim();
  } catch {
    return "";
  }
}

function hasDotEnvApiKey(dshHome) {
  return Boolean(readDotEnvApiKey(dshHome));
}

function maskApiKey(key) {
  if (!key) return "";
  if (key.length <= 8) return "****";
  const prefix = key.startsWith("sk-") ? "sk-" : "";
  return `${prefix}****${key.slice(-4)}`;
}

function getApiKeyStatus(dshHome) {
  const envFile = path.join(dshHome, ".env");
  const dotEnvKey = readDotEnvApiKey(dshHome);
  if (dotEnvKey) {
    return { configured: true, masked: maskApiKey(dotEnvKey), source: "dotenv", envFile };
  }
  const procKey = (process.env.DEEPSEEK_API_KEY || "").trim();
  if (procKey) {
    return { configured: true, masked: maskApiKey(procKey), source: "env", envFile };
  }
  return { configured: false, masked: "", source: "none", envFile };
}

function writeDotEnvApiKey(dshHome, rawKey) {
  const cleanKey = typeof rawKey === "string" ? rawKey.replace(/[\r\n]/g, "").trim() : "";
  fs.mkdirSync(dshHome, { recursive: true });
  const envFile = path.join(dshHome, ".env");
  let lines = [];
  try {
    lines = fs
      .readFileSync(envFile, "utf8")
      .split(/\r?\n/)
      .filter((line) => !/^\s*DEEPSEEK_API_KEY\s*=/.test(line));
  } catch {
    lines = [];
  }
  while (lines.length && !lines[lines.length - 1].trim()) {
    lines.pop();
  }
  if (cleanKey) {
    lines.push(`DEEPSEEK_API_KEY=${cleanKey}`);
  }
  const output = lines.length ? lines.join("\n") + "\n" : "";
  fs.writeFileSync(envFile, output, { encoding: "utf8", mode: 0o600 });
  return getApiKeyStatus(dshHome);
}

function spawnDsh(dshBin, args, cwd, env) {
  const options = {
    cwd,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  };
  if (process.platform === "win32") {
    return spawn("cmd.exe", ["/d", "/c", dshBin, ...args], options);
  }
  return spawn(dshBin, args, options);
}

const tasks = new Map();
const MAX_TASKS = 20;

function trimTasks() {
  while (tasks.size > MAX_TASKS) {
    const oldestKey = tasks.keys().next().value;
    const oldest = tasks.get(oldestKey);
    if (oldest && oldest.status === "running") break;
    tasks.delete(oldestKey);
  }
}

function serializeTask(entry) {
  const endMs = entry.finishedAt || Date.now();
  return {
    id: entry.id,
    status: entry.status,
    model: entry.model,
    provider: entry.provider,
    workspaceDir: entry.workspaceDir,
    taskPreview: entry.task.length > 140 ? entry.task.slice(0, 140) + "..." : entry.task,
    exitCode: entry.exitCode,
    elapsedSeconds: Math.max(0, Math.round((endMs - entry.startedAt) / 1000)),
    stdoutTail: entry.stdout.slice(-4000),
    stderrTail: entry.stderr.slice(-2000),
  };
}

function getAppState() {
  const settings = loadSettings();
  const taskList = Array.from(tasks.values())
    .reverse()
    .map(serializeTask);
  return {
    settings,
    apiKeyStatus: getApiKeyStatus(settings.dshHome),
    tasks: taskList,
  };
}

function startDshProcess({ task, workspaceDir, sessionId, jsonEvents, model, provider }) {
  const settings = loadSettings();
  if (!settings.enabled) {
    return {
      error:
        "Deepseek Co-Op delegation is currently PAUSED via the toggle switch in the Deepseek Co-Op panel. Handle this task directly in Antigravity without calling DSH, or ask the user to re-enable Co-Op.",
    };
  }
  if (typeof task !== "string" || !task.trim()) {
    return { error: "Error: 'task' must be a non-empty string." };
  }
  if (typeof workspaceDir !== "string" || !workspaceDir.trim()) {
    return { error: "Error: 'workspaceDir' must be a non-empty path." };
  }
  try {
    const stat = fs.statSync(workspaceDir);
    if (!stat.isDirectory()) {
      return { error: `Error: '${workspaceDir}' is not a directory.` };
    }
  } catch (err) {
    return { error: `Error accessing workspaceDir '${workspaceDir}': ${err.message}` };
  }

  const activeModel = typeof model === "string" && model.trim() ? model.trim() : settings.model;
  const activeProvider = typeof provider === "string" && provider.trim() ? provider.trim() : settings.provider;
  const dshHome = settings.dshHome;
  const dshBin = settings.dshBin;
  const timeoutMs = settings.timeoutSeconds * 1000;

  try {
    fs.mkdirSync(dshHome, { recursive: true });
  } catch (err) {
    return { error: `Error creating DSH_HOME '${dshHome}': ${err.message}` };
  }

  const modelPatchPath = writeModelPatch(activeProvider, activeModel);
  const args = ["headless", "--patch", PATCH_PATH, "--patch", modelPatchPath];
  if (jsonEvents) args.push("--json");
  if (typeof sessionId === "string" && sessionId.trim()) {
    args.push("--session-id", sessionId.trim());
  }
  args.push("-");

  const env = { ...process.env, DSH_HOME: dshHome };
  if (hasDotEnvApiKey(dshHome)) {
    delete env.DEEPSEEK_API_KEY;
  }

  const id = `dsh-${crypto.randomBytes(3).toString("hex")}`;
  const entry = {
    id,
    task,
    workspaceDir,
    model: activeModel,
    provider: activeProvider,
    status: "running",
    startedAt: Date.now(),
    finishedAt: null,
    exitCode: null,
    stdout: "",
    stderr: "",
    child: null,
    timer: null,
    donePromise: null,
  };

  const child = spawnDsh(dshBin, args, workspaceDir, env);
  entry.child = child;
  tasks.set(id, entry);
  trimTasks();

  entry.donePromise = new Promise((resolve) => {
    let settled = false;
    const finish = (status, code) => {
      if (settled) return;
      settled = true;
      if (entry.timer) clearTimeout(entry.timer);
      entry.status = status;
      entry.exitCode = code;
      entry.finishedAt = Date.now();
      entry.child = null;
      resolve(entry);
    };

    entry.timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish("timed_out", 124);
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      entry.stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      entry.stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      entry.stderr += `\nFailed to spawn '${dshBin}': ${err.message}`;
      finish("failed", 1);
    });
    child.on("close", (code) => {
      if (entry.status === "cancelled") {
        finish("cancelled", code ?? 1);
      } else {
        finish(code === 0 ? "completed" : "failed", code ?? 1);
      }
    });

    child.stdin.write(task, "utf8");
    child.stdin.end();
  });

  return { entry };
}

function cancelTaskById(taskId) {
  const entry = tasks.get(taskId);
  if (!entry) return { found: false, message: `Task '${taskId}' not found.` };
  if (entry.status !== "running" || !entry.child) {
    return { found: true, message: `Task '${taskId}' is already ${entry.status}.` };
  }
  entry.status = "cancelled";
  try {
    entry.child.kill();
  } catch {
    // ignore
  }
  return { found: true, message: `Cancelled task '${taskId}'.` };
}

function formatCompletedEntry(entry) {
  const parts = [];
  if (entry.stdout.trim()) parts.push(entry.stdout.trim());
  if (entry.stderr.trim()) parts.push(`[stderr]\n${entry.stderr.trim()}`);
  const output = parts.join("\n\n") || `(exit code ${entry.exitCode}, no output)`;
  const isError = entry.status !== "completed";
  const prefix = isError ? `DSH task ${entry.id} ${entry.status} (exit code ${entry.exitCode})\n\n` : "";
  return {
    isError,
    content: [{ type: "text", text: prefix + output }],
    structuredContent: serializeTask(entry),
  };
}

const TOOLS = [
  {
    name: "run_dsh_task",
    description:
      "Run a coding or implementation task synchronously using DeepSeek Harness (dsh headless) inside a workspace directory. Uses the configured Executor model from Deepseek Co-Op settings (default: deepseek-flash) unless overridden via 'model'.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "Task prompt or step-doc instruction for DSH." },
        workspaceDir: { type: "string", description: "Absolute path to the target project workspace directory." },
        model: { type: "string", description: "Optional DeepSeek model ID override (e.g. deepseek-flash, deepseek-reasoner)." },
        sessionId: { type: "string", description: "Optional DSH session ID to resume a previous session." },
        jsonEvents: { type: "boolean", description: "Optional. Pass --json to dsh headless." },
      },
      required: ["task", "workspaceDir"],
    },
  },
  {
    name: "dispatch_dsh_task",
    description:
      "Start a DeepSeek Harness (dsh headless) task asynchronously in the background and immediately return a taskId. Use for longer coding steps to avoid MCP timeouts, then poll with get_dsh_task_status.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "Task prompt or step-doc instruction for DSH." },
        workspaceDir: { type: "string", description: "Absolute path to the target project workspace directory." },
        model: { type: "string", description: "Optional DeepSeek model ID override." },
        sessionId: { type: "string", description: "Optional DSH session ID to resume." },
        jsonEvents: { type: "boolean", description: "Optional. Pass --json to dsh headless." },
      },
      required: ["task", "workspaceDir"],
    },
  },
  {
    name: "get_dsh_task_status",
    description:
      "Check the status and output of an async DSH task by taskId, or list all recent DSH tasks if taskId is omitted.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Optional taskId returned by dispatch_dsh_task." },
      },
    },
  },
  {
    name: "cancel_dsh_task",
    description: "Cancel a currently running background DSH task by taskId.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "The taskId to cancel." },
      },
      required: ["taskId"],
    },
  },
  {
    name: "open_coop_settings",
    title: "Deepseek Co-Op",
    description:
      "Open the Deepseek Co-Op Orchestrator settings and task dashboard UI to select the DeepSeek Executor model, configure DSH_HOME/DSH_BIN, and monitor DSH tasks.",
    inputSchema: {
      type: "object",
      properties: {},
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "Deepseek Co-Op" },
          { type: "global", title: "Deepseek Co-Op" },
        ],
      },
    },
  },
  {
    name: "app_get_state",
    description: "App-only: fetch current Deepseek Co-Op settings and recent task list.",
    inputSchema: { type: "object", properties: {} },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "app_save_settings",
    description: "App-only: save Deepseek Co-Op Executor model and runtime settings.",
    inputSchema: {
      type: "object",
      properties: {
        model: { type: "string" },
        provider: { type: "string" },
        timeoutSeconds: { type: "number" },
        dshHome: { type: "string" },
        dshBin: { type: "string" },
        apiKey: { type: "string" },
        language: { type: "string" },
        enabled: { type: "boolean" },
      },
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "app_save_api_key",
    description: "App-only: write or clear DEEPSEEK_API_KEY inside the isolated DSH_HOME .env file.",
    inputSchema: {
      type: "object",
      properties: {
        apiKey: { type: "string" },
        dshHome: { type: "string" },
        clear: { type: "boolean" },
      },
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "app_cancel_task",
    description: "App-only: cancel a running DSH task from the UI.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
      },
      required: ["taskId"],
    },
    _meta: { ui: { visibility: ["app"] } },
  },
];

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function sendResult(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = msg;
  if (id === undefined || id === null) return;

  try {
    if (method === "initialize") {
      sendResult(id, {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: "dsh-mcp-server", version: "0.1.5" },
      });
    } else if (method === "ping") {
      sendResult(id, {});
    } else if (method === "tools/list") {
      sendResult(id, { tools: TOOLS });
    } else if (method === "resources/list") {
      sendResult(id, {
        resources: [
          {
            uri: APP_URI,
            name: "Deepseek Co-Op Settings",
            mimeType: "text/html;profile=mcp-app",
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      });
    } else if (method === "resources/read") {
      if (params?.uri !== APP_URI) {
        sendError(id, -32602, `Unknown resource URI: ${params?.uri}`);
        return;
      }
      const html = fs.readFileSync(SETTINGS_HTML_PATH, "utf8");
      sendResult(id, {
        contents: [
          {
            uri: APP_URI,
            mimeType: "text/html;profile=mcp-app",
            text: html,
          },
        ],
      });
    } else if (method === "tools/call") {
      const name = params?.name;
      const args = params?.arguments ?? {};

      if (name === "run_dsh_task") {
        const started = startDshProcess(args);
        if (started.error) {
          sendResult(id, { isError: true, content: [{ type: "text", text: started.error }] });
          return;
        }
        const done = await started.entry.donePromise;
        sendResult(id, formatCompletedEntry(done));
      } else if (name === "dispatch_dsh_task") {
        const started = startDshProcess(args);
        if (started.error) {
          sendResult(id, { isError: true, content: [{ type: "text", text: started.error }] });
          return;
        }
        const summary = serializeTask(started.entry);
        sendResult(id, {
          content: [
            {
              type: "text",
              text: `Dispatched DSH task ${summary.id} (model: ${summary.model}) in ${summary.workspaceDir}. Poll with get_dsh_task_status.`,
            },
          ],
          structuredContent: summary,
        });
      } else if (name === "get_dsh_task_status") {
        if (typeof args.taskId === "string" && args.taskId.trim()) {
          const entry = tasks.get(args.taskId.trim());
          if (!entry) {
            sendResult(id, {
              isError: true,
              content: [{ type: "text", text: `Task '${args.taskId}' not found.` }],
            });
            return;
          }
          const summary = serializeTask(entry);
          sendResult(id, {
            content: [{ type: "text", text: JSON.stringify(summary, null, 2) }],
            structuredContent: summary,
          });
        } else {
          const state = getAppState();
          sendResult(id, {
            content: [{ type: "text", text: JSON.stringify(state.tasks, null, 2) }],
            structuredContent: state,
          });
        }
      } else if (name === "cancel_dsh_task") {
        const res = cancelTaskById(args.taskId);
        sendResult(id, {
          isError: !res.found,
          content: [{ type: "text", text: res.message }],
        });
      } else if (name === "open_coop_settings" || name === "app_get_state") {
        const state = getAppState();
        sendResult(id, {
          content: [
            {
              type: "text",
              text: `Deepseek Co-Op [${state.settings.enabled ? "ON" : "PAUSED"}] Executor model: ${state.settings.model} (${state.settings.provider}). Recent tasks: ${state.tasks.length}.`,
            },
          ],
          structuredContent: state,
        });
      } else if (name === "app_save_settings") {
        const updated = saveSettings(args);
        if (typeof args.apiKey === "string" && args.apiKey.trim()) {
          writeDotEnvApiKey(updated.dshHome, args.apiKey);
        }
        const state = getAppState();
        sendResult(id, {
          content: [{ type: "text", text: `Saved settings. Executor model: ${updated.model}` }],
          structuredContent: state,
        });
      } else if (name === "app_save_api_key") {
        const current = loadSettings();
        const targetHome =
          typeof args.dshHome === "string" && args.dshHome.trim() ? args.dshHome.trim() : current.dshHome;
        if (targetHome !== current.dshHome) {
          saveSettings({ dshHome: targetHome });
        }
        if (args.clear) {
          writeDotEnvApiKey(targetHome, "");
        } else {
          const key = typeof args.apiKey === "string" ? args.apiKey.trim() : "";
          if (!key) {
            sendResult(id, {
              isError: true,
              content: [{ type: "text", text: "API key cannot be empty." }],
              structuredContent: getAppState(),
            });
            return;
          }
          writeDotEnvApiKey(targetHome, key);
        }
        const state = getAppState();
        sendResult(id, {
          content: [
            {
              type: "text",
              text: args.clear
                ? "Cleared DEEPSEEK_API_KEY from isolated .env."
                : "Configured DEEPSEEK_API_KEY in isolated .env.",
            },
          ],
          structuredContent: state,
        });
      } else if (name === "app_cancel_task") {
        const res = cancelTaskById(args.taskId);
        const state = getAppState();
        sendResult(id, {
          isError: !res.found,
          content: [{ type: "text", text: res.message }],
          structuredContent: state,
        });
      } else {
        sendError(id, -32601, `Unknown tool: ${name}`);
      }
    } else {
      sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    sendError(id, -32603, err?.message || "Internal error");
  }
});
