import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  cleanupWorktreeAndBranch,
  collectWorktreeSummary,
  createTaskWorktree,
  discardTaskWorktree,
  inspectTaskWorktree,
  mergeTaskWorktree,
} from "./git-worktree.mjs";
import {
  DEFAULT_LMSTUDIO_BASE_URL,
  OPENAI_ENDPOINT_PRESETS,
  detectEndpointPreset,
  ensureLmStudioServer,
  normalizeBaseUrl,
  parseLocalEndpoint,
  runLmStudioTask,
} from "./lmstudio-runner.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PATCH_PATH = path.resolve(__dirname, "../resources/headless-safe.patch.yml");
const CATALOG_PROBE_SCRIPT_PATH = path.resolve(__dirname, "./dsh-catalog-probe.mjs");
const SETTINGS_HTML_PATH = path.resolve(__dirname, "../resources/settings.html");
const APP_URI = "ui://dsh-coop/settings.html";
const MAX_OUTPUT_BUFFER_CHARS = 200 * 1024;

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
const LMSTUDIO_ENV_FILE = path.join(DATA_DIR, ".lmstudio.env");
const WORKTREES_DIR = path.join(DATA_DIR, "worktrees");

const VALID_PRESETS = new Set([...Object.keys(OPENAI_ENDPOINT_PRESETS), "custom"]);

function normalizePreset(val) {
  if (typeof val !== "string") return "";
  const trimmed = val.trim().toLowerCase();
  return VALID_PRESETS.has(trimmed) ? trimmed : "";
}

function normalizeLanguage(val) {
  if (val === "zh" || val === "en") return val;
  return "";
}

function normalizeBackend(val) {
  if (val === "lmstudio" || val === "deepseek") return val;
  return "";
}

function normalizeLmStudioMode(val) {
  if (val === "agent" || val === "chat") return val;
  return "";
}

function clampInt(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function defaultSettings() {
  const lmstudioBaseUrl = normalizeBaseUrl(process.env.LMSTUDIO_BASE_URL || DEFAULT_LMSTUDIO_BASE_URL);
  return {
    enabled: process.env.DSH_COOP_ENABLED === "false" ? false : true,
    backend: normalizeBackend(process.env.DSH_DEFAULT_BACKEND?.trim()) || "deepseek",
    model: process.env.DSH_MODEL?.trim() || "deepseek-flash",
    provider: process.env.DSH_PROVIDER?.trim() || "deepseek-official",
    dshBin: process.env.DSH_BIN?.trim() || "dsh",
    dshHome: process.env.DSH_HOME?.trim() || path.join(os.homedir(), ".dsh-headless"),
    lmstudioBaseUrl,
    lmstudioPreset:
      normalizePreset(process.env.LMSTUDIO_PRESET?.trim()) || detectEndpointPreset(lmstudioBaseUrl),
    lmstudioModel: process.env.LMSTUDIO_MODEL?.trim() || "",
    lmstudioMode: normalizeLmStudioMode(process.env.LMSTUDIO_MODE?.trim()) || "agent",
    lmstudioMaxTurns: clampInt(process.env.LMSTUDIO_MAX_TURNS, 1, 30, 10),
    lmstudioSerialQueue: process.env.LMSTUDIO_SERIAL_QUEUE === "false" ? false : true,
    lmstudioAutoStart: process.env.LMSTUDIO_AUTO_START === "false" ? false : true,
    defaultWorktree: process.env.DSH_DEFAULT_WORKTREE === "true",
    timeoutSeconds: clampInt(process.env.DSH_TIMEOUT_SECONDS, 30, 1800, 300),
    language: normalizeLanguage(process.env.DSH_UI_LANG?.trim()),
  };
}

function loadSettings() {
  const defaults = defaultSettings();
  try {
    const raw = fs.readFileSync(SETTINGS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const lmstudioBaseUrl =
      typeof parsed.lmstudioBaseUrl === "string" && parsed.lmstudioBaseUrl.trim()
        ? normalizeBaseUrl(parsed.lmstudioBaseUrl)
        : defaults.lmstudioBaseUrl;
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : defaults.enabled,
      backend: normalizeBackend(parsed.backend) || defaults.backend,
      model: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : defaults.model,
      provider:
        typeof parsed.provider === "string" && parsed.provider.trim() ? parsed.provider.trim() : defaults.provider,
      dshBin: typeof parsed.dshBin === "string" && parsed.dshBin.trim() ? parsed.dshBin.trim() : defaults.dshBin,
      dshHome: typeof parsed.dshHome === "string" && parsed.dshHome.trim() ? parsed.dshHome.trim() : defaults.dshHome,
      lmstudioBaseUrl,
      lmstudioPreset: normalizePreset(parsed.lmstudioPreset) || detectEndpointPreset(lmstudioBaseUrl),
      lmstudioModel:
        typeof parsed.lmstudioModel === "string" ? parsed.lmstudioModel.trim() : defaults.lmstudioModel,
      lmstudioMode: normalizeLmStudioMode(parsed.lmstudioMode) || defaults.lmstudioMode,
      lmstudioMaxTurns: clampInt(parsed.lmstudioMaxTurns, 1, 30, defaults.lmstudioMaxTurns),
      lmstudioSerialQueue:
        typeof parsed.lmstudioSerialQueue === "boolean" ? parsed.lmstudioSerialQueue : defaults.lmstudioSerialQueue,
      lmstudioAutoStart:
        typeof parsed.lmstudioAutoStart === "boolean" ? parsed.lmstudioAutoStart : defaults.lmstudioAutoStart,
      defaultWorktree:
        typeof parsed.defaultWorktree === "boolean" ? parsed.defaultWorktree : defaults.defaultWorktree,
      timeoutSeconds: clampInt(parsed.timeoutSeconds, 30, 1800, defaults.timeoutSeconds),
      language: normalizeLanguage(parsed.language) || defaults.language,
    };
  } catch {
    return defaults;
  }
}

function saveSettings(patch) {
  const current = loadSettings();
  const lmstudioBaseUrl =
    typeof patch.lmstudioBaseUrl === "string" && patch.lmstudioBaseUrl.trim()
      ? normalizeBaseUrl(patch.lmstudioBaseUrl)
      : current.lmstudioBaseUrl;
  const lmstudioPreset =
    normalizePreset(patch.lmstudioPreset) ||
    (typeof patch.lmstudioBaseUrl === "string" && patch.lmstudioBaseUrl.trim()
      ? detectEndpointPreset(lmstudioBaseUrl)
      : current.lmstudioPreset || detectEndpointPreset(lmstudioBaseUrl));
  const next = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    backend: normalizeBackend(patch.backend) || current.backend,
    model: typeof patch.model === "string" && patch.model.trim() ? patch.model.trim() : current.model,
    provider: typeof patch.provider === "string" && patch.provider.trim() ? patch.provider.trim() : current.provider,
    dshBin: typeof patch.dshBin === "string" && patch.dshBin.trim() ? patch.dshBin.trim() : current.dshBin,
    dshHome: typeof patch.dshHome === "string" && patch.dshHome.trim() ? patch.dshHome.trim() : current.dshHome,
    lmstudioBaseUrl,
    lmstudioPreset,
    lmstudioModel:
      typeof patch.lmstudioModel === "string" ? patch.lmstudioModel.trim() : current.lmstudioModel,
    lmstudioMode: normalizeLmStudioMode(patch.lmstudioMode) || current.lmstudioMode,
    lmstudioMaxTurns:
      patch.lmstudioMaxTurns !== undefined
        ? clampInt(patch.lmstudioMaxTurns, 1, 30, current.lmstudioMaxTurns)
        : current.lmstudioMaxTurns,
    lmstudioSerialQueue:
      typeof patch.lmstudioSerialQueue === "boolean" ? patch.lmstudioSerialQueue : current.lmstudioSerialQueue,
    lmstudioAutoStart:
      typeof patch.lmstudioAutoStart === "boolean" ? patch.lmstudioAutoStart : current.lmstudioAutoStart,
    defaultWorktree:
      typeof patch.defaultWorktree === "boolean" ? patch.defaultWorktree : current.defaultWorktree,
    timeoutSeconds:
      patch.timeoutSeconds !== undefined
        ? clampInt(patch.timeoutSeconds, 30, 1800, current.timeoutSeconds)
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

const dshCatalogCache = new Map();
const DSH_CATALOG_TTL_MS = 5 * 60 * 1000;

function invalidateDshCatalogCache(dshHome) {
  const suffix = `::${dshHome}`;
  for (const key of dshCatalogCache.keys()) {
    if (key.endsWith(suffix)) {
      dshCatalogCache.delete(key);
    }
  }
}

function writeCatalogProbePatch() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const patchFile = path.join(DATA_DIR, "catalog-probe.patch.yml");
  const scriptPosix = CATALOG_PROBE_SCRIPT_PATH.replace(/\\/g, "/");
  const content = [
    "- id: headless-runner",
    "  disabled: true",
    "- insert:",
    "    - id: dsh-coop-catalog-probe",
    `      name: ${JSON.stringify(scriptPosix)}`,
    "",
  ].join("\n");
  fs.writeFileSync(patchFile, content, "utf8");
  return patchFile;
}

function discoverDshCatalog({ dshBin, dshHome, forceRefresh = false }) {
  const bin = typeof dshBin === "string" && dshBin.trim() ? dshBin.trim() : "dsh";
  const home = typeof dshHome === "string" && dshHome.trim() ? dshHome.trim() : path.join(os.homedir(), ".dsh-headless");
  const cacheKey = `${bin}::${home}`;
  const cached = dshCatalogCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < DSH_CATALOG_TTL_MS) {
    return Promise.resolve({ ...cached.result, cached: true });
  }

  let probePatchPath;
  try {
    fs.mkdirSync(home, { recursive: true });
    probePatchPath = writeCatalogProbePatch();
  } catch (err) {
    return Promise.resolve({
      ok: false,
      providers: [],
      error: `Failed to prepare DSH catalog probe: ${err.message}`,
    });
  }

  const env = { ...process.env, DSH_HOME: home };
  if (hasDotEnvApiKey(home)) {
    delete env.DEEPSEEK_API_KEY;
  }

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawnDsh(bin, ["headless", "--patch", probePatchPath, "probe"], os.homedir(), env);
    if (child.stdin) child.stdin.end();
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result.ok) {
        dshCatalogCache.set(cacheKey, { fetchedAt: Date.now(), result });
      }
      resolve(result);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish({ ok: false, providers: [], error: "DSH catalog probe timed out after 20s" });
    }, 20000);

    child.stdout.on("data", (chunk) => {
      stdout = appendCapped(stdout, chunk.toString("utf8"));
    });
    child.stderr.on("data", (chunk) => {
      stderr = appendCapped(stderr, chunk.toString("utf8"));
    });
    child.on("error", (err) => {
      finish({ ok: false, providers: [], error: `Failed to spawn '${bin}': ${err.message}` });
    });
    child.on("close", (code) => {
      const marker = "__DSH_CATALOG_JSON__";
      const idx = stdout.lastIndexOf(marker);
      if (idx !== -1) {
        const line = stdout.slice(idx + marker.length).split(/\r?\n/)[0].trim();
        try {
          const parsed = JSON.parse(line);
          const providers = Array.isArray(parsed.providers) ? parsed.providers : [];
          finish({ ok: true, providers, dshHome: home });
          return;
        } catch (err) {
          finish({ ok: false, providers: [], error: `Invalid catalog JSON: ${err.message}` });
          return;
        }
      }
      const errDetail = stderr.trim().split(/\r?\n/).slice(-4).join(" | ") || `exit code ${code}`;
      finish({ ok: false, providers: [], error: errDetail });
    });
  });
}

function readEnvFileKey(envFile, varName) {
  try {
    const content = fs.readFileSync(envFile, "utf8");
    const regex = new RegExp(`^\\s*${varName}\\s*=\\s*(.+?)\\s*$`, "m");
    const match = content.match(regex);
    if (!match) return "";
    return match[1].replace(/^["']|["']$/g, "").trim();
  } catch {
    return "";
  }
}

function writeEnvFileKey(envFile, varName, rawKey) {
  const cleanKey = typeof rawKey === "string" ? rawKey.replace(/[\r\n]/g, "").trim() : "";
  fs.mkdirSync(path.dirname(envFile), { recursive: true });
  const lineMatcher = new RegExp(`^\\s*${varName}\\s*=`);
  let lines = [];
  try {
    lines = fs
      .readFileSync(envFile, "utf8")
      .split(/\r?\n/)
      .filter((line) => !lineMatcher.test(line));
  } catch {
    lines = [];
  }
  while (lines.length && !lines[lines.length - 1].trim()) {
    lines.pop();
  }
  if (cleanKey) {
    lines.push(`${varName}=${cleanKey}`);
  }
  const output = lines.length ? lines.join("\n") + "\n" : "";
  fs.writeFileSync(envFile, output, { encoding: "utf8", mode: 0o600 });
}

function readDotEnvApiKey(dshHome) {
  return readEnvFileKey(path.join(dshHome, ".env"), "DEEPSEEK_API_KEY");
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
  const envFile = path.join(dshHome, ".env");
  writeEnvFileKey(envFile, "DEEPSEEK_API_KEY", rawKey);
  return getApiKeyStatus(dshHome);
}

function getLmStudioApiKey() {
  return readEnvFileKey(LMSTUDIO_ENV_FILE, "LMSTUDIO_API_KEY") || (process.env.LMSTUDIO_API_KEY || "").trim();
}

function getLmStudioApiKeyStatus() {
  const fileKey = readEnvFileKey(LMSTUDIO_ENV_FILE, "LMSTUDIO_API_KEY");
  if (fileKey) {
    return { configured: true, masked: maskApiKey(fileKey), source: "dotenv" };
  }
  const procKey = (process.env.LMSTUDIO_API_KEY || "").trim();
  if (procKey) {
    return { configured: true, masked: maskApiKey(procKey), source: "env" };
  }
  return { configured: false, masked: "", source: "none" };
}

function writeLmStudioApiKey(rawKey) {
  writeEnvFileKey(LMSTUDIO_ENV_FILE, "LMSTUDIO_API_KEY", rawKey);
  return getLmStudioApiKeyStatus();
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

function appendCapped(buf, chunk) {
  const next = buf + chunk;
  if (next.length > MAX_OUTPUT_BUFFER_CHARS) {
    return next.slice(-MAX_OUTPUT_BUFFER_CHARS);
  }
  return next;
}

const tasks = new Map();
const MAX_TASKS = 20;
const lmstudioQueue = [];
let lmstudioRunning = false;

function trimTasks() {
  while (tasks.size > MAX_TASKS) {
    let evictKey = null;
    for (const [key, value] of tasks.entries()) {
      if (value.status !== "running" && value.status !== "queued" && value.worktree?.state !== "ready") {
        evictKey = key;
        break;
      }
    }
    if (!evictKey) break;
    tasks.delete(evictKey);
  }
}

async function finalizeWorktreeSummary(entry) {
  if (!entry.worktree) return;
  try {
    entry.worktree.summary = await collectWorktreeSummary({
      worktreePath: entry.worktree.worktreePath,
      baseCommit: entry.worktree.baseCommit,
    });
  } catch {
    entry.worktree.summary = { dirty: false, commitCount: 0, changedFiles: [], diffStat: "" };
  }
  entry.worktree.state = "ready";
}

function serializeTask(entry) {
  const endMs = entry.finishedAt || Date.now();
  const elapsedSeconds = entry.startedAt ? Math.max(0, Math.round((endMs - entry.startedAt) / 1000)) : 0;
  return {
    id: entry.id,
    backend: entry.backend,
    mode: entry.mode,
    turns: entry.turns,
    status: entry.status,
    model: entry.model,
    provider: entry.provider,
    workspaceDir: entry.workspaceDir,
    taskPreview: entry.task.length > 140 ? entry.task.slice(0, 140) + "..." : entry.task,
    exitCode: entry.exitCode,
    elapsedSeconds,
    stdoutTail: entry.stdout.slice(-4000),
    stderrTail: entry.stderr.slice(-2000),
    worktree: entry.worktree
      ? {
          enabled: true,
          branch: entry.worktree.branch,
          worktreePath: entry.worktree.worktreePath,
          executionDir: entry.worktree.executionDir,
          repoRoot: entry.worktree.repoRoot,
          baseCommit: entry.worktree.baseCommit,
          state: entry.worktree.state,
          changedFiles: entry.worktree.summary?.changedFiles || [],
          commitCount: entry.worktree.summary?.commitCount || 0,
          diffStat: entry.worktree.summary?.diffStat || "",
        }
      : null,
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
    lmstudioApiKeyStatus: getLmStudioApiKeyStatus(),
    tasks: taskList,
  };
}

async function startDshProcess(
  { task, workspaceDir, originalWorkspaceDir, taskId, worktreeMeta, sessionId, jsonEvents, model, provider },
  settings
) {
  const activeModel = typeof model === "string" && model.trim() ? model.trim() : settings.model;
  const activeProvider = typeof provider === "string" && provider.trim() ? provider.trim() : settings.provider;
  const dshHome = settings.dshHome;
  const dshBin = settings.dshBin;
  const timeoutMs = settings.timeoutSeconds * 1000;

  try {
    fs.mkdirSync(dshHome, { recursive: true });
  } catch (err) {
    if (worktreeMeta) {
      await cleanupWorktreeAndBranch(worktreeMeta).catch(() => {});
    }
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

  const id = taskId || `dsh-${crypto.randomBytes(3).toString("hex")}`;
  const entry = {
    id,
    backend: "deepseek",
    mode: null,
    turns: null,
    task,
    workspaceDir: originalWorkspaceDir || workspaceDir,
    model: activeModel,
    provider: activeProvider,
    worktree: worktreeMeta || null,
    status: "running",
    startedAt: Date.now(),
    finishedAt: null,
    exitCode: null,
    stdout: "",
    stderr: "",
    child: null,
    abortController: null,
    cancelReason: null,
    queuedFinish: null,
    timer: null,
    donePromise: null,
  };

  const child = spawnDsh(dshBin, args, workspaceDir, env);
  entry.child = child;
  tasks.set(id, entry);
  trimTasks();

  entry.donePromise = new Promise((resolve) => {
    let settled = false;
    const finish = async (status, code) => {
      if (settled) return;
      settled = true;
      if (entry.timer) clearTimeout(entry.timer);
      entry.status = status;
      entry.exitCode = code;
      entry.finishedAt = Date.now();
      entry.child = null;
      await finalizeWorktreeSummary(entry);
      resolve(entry);
    };

    entry.timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      void finish("timed_out", 124);
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      entry.stdout = appendCapped(entry.stdout, chunk.toString("utf8"));
    });
    child.stderr.on("data", (chunk) => {
      entry.stderr = appendCapped(entry.stderr, chunk.toString("utf8"));
    });
    child.on("error", (err) => {
      entry.stderr = appendCapped(entry.stderr, `\nFailed to spawn '${dshBin}': ${err.message}`);
      void finish("failed", 1);
    });
    child.on("close", (code) => {
      if (entry.status === "cancelled") {
        void finish("cancelled", code ?? 1);
      } else {
        void finish(code === 0 ? "completed" : "failed", code ?? 1);
      }
    });

    child.stdin.write(task, "utf8");
    child.stdin.end();
  });

  return { entry };
}

function drainLmStudioQueue() {
  if (lmstudioRunning || !lmstudioQueue.length) return;
  const next = lmstudioQueue.shift();
  if (!next) return;
  next();
}

function startLmStudioTask(
  { task, workspaceDir, originalWorkspaceDir, taskId, worktreeMeta, model, mode, maxTurns },
  settings
) {
  const activeModel = typeof model === "string" && model.trim() ? model.trim() : settings.lmstudioModel;
  const activeMode = normalizeLmStudioMode(mode) || settings.lmstudioMode || "agent";
  const activeMaxTurns =
    maxTurns !== undefined ? clampInt(maxTurns, 1, 30, settings.lmstudioMaxTurns) : settings.lmstudioMaxTurns;
  const baseUrl = settings.lmstudioBaseUrl;
  const providerPreset = settings.lmstudioPreset;
  const apiKey = getLmStudioApiKey();
  const timeoutMs = settings.timeoutSeconds * 1000;
  const endpoint = parseLocalEndpoint(baseUrl);
  const useSerialQueue = endpoint.isLocal && settings.lmstudioSerialQueue !== false;

  const id = taskId || `lms-${crypto.randomBytes(3).toString("hex")}`;
  const entry = {
    id,
    backend: "lmstudio",
    mode: activeMode,
    turns: null,
    task,
    workspaceDir: originalWorkspaceDir || workspaceDir,
    model: activeModel || "auto",
    provider: baseUrl,
    worktree: worktreeMeta || null,
    status: useSerialQueue && lmstudioRunning ? "queued" : "running",
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    stdout: "",
    stderr: "",
    child: null,
    abortController: null,
    cancelReason: null,
    queuedFinish: null,
    timer: null,
    donePromise: null,
  };

  tasks.set(id, entry);
  trimTasks();

  entry.donePromise = new Promise((resolve) => {
    let settled = false;
    const finalize = async (status, code) => {
      if (settled) return;
      settled = true;
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      entry.status = status;
      entry.exitCode = code;
      entry.finishedAt = Date.now();
      entry.abortController = null;
      entry.queuedFinish = null;
      await finalizeWorktreeSummary(entry);
      resolve(entry);
    };

    entry.queuedFinish = () => {
      entry.stderr = appendCapped(entry.stderr, "Task cancelled while waiting in local serial queue.\n");
      void finalize("cancelled", 130);
    };

    const launch = async () => {
      if (settled || entry.status === "cancelled") {
        drainLmStudioQueue();
        return;
      }

      if (useSerialQueue) {
        lmstudioRunning = true;
      }

      entry.status = "running";
      entry.startedAt = Date.now();
      const abortController = new AbortController();
      entry.abortController = abortController;

      entry.timer = setTimeout(() => {
        entry.cancelReason = "timed_out";
        abortController.abort(new Error(`Timed out after ${settings.timeoutSeconds}s`));
      }, timeoutMs);

      try {
        const result = await runLmStudioTask({
          task,
          workspaceDir,
          baseUrl,
          model: activeModel,
          apiKey,
          providerPreset,
          mode: activeMode,
          maxTurns: activeMaxTurns,
          autoStart: settings.lmstudioAutoStart !== false,
          timeoutMs,
          signal: abortController.signal,
          onLog: (chunk) => {
            entry.stdout = appendCapped(entry.stdout, chunk);
          },
          onErrLog: (chunk) => {
            entry.stderr = appendCapped(entry.stderr, chunk);
          },
        });
        if (result.model) entry.model = result.model;
        entry.turns = result.turns ?? null;

        if (entry.cancelReason === "cancelled") {
          await finalize("cancelled", 130);
        } else if (entry.cancelReason === "timed_out") {
          await finalize("timed_out", 124);
        } else {
          await finalize("completed", result.exitCode ?? 0);
        }
      } catch (err) {
        if (entry.cancelReason === "cancelled") {
          entry.stderr = appendCapped(entry.stderr, "\nTask cancelled.\n");
          await finalize("cancelled", 130);
        } else if (entry.cancelReason === "timed_out") {
          entry.stderr = appendCapped(entry.stderr, `\nTimed out after ${settings.timeoutSeconds}s.\n`);
          await finalize("timed_out", 124);
        } else {
          entry.stderr = appendCapped(entry.stderr, `\n${err?.message || String(err)}\n`);
          await finalize("failed", 1);
        }
      } finally {
        if (useSerialQueue) {
          lmstudioRunning = false;
          drainLmStudioQueue();
        }
      }
    };

    if (useSerialQueue && lmstudioRunning) {
      lmstudioQueue.push(launch);
    } else {
      launch();
    }
  });

  return { entry };
}

async function startCoopTask(args) {
  const settings = loadSettings();
  if (!settings.enabled) {
    return {
      error:
        "Deepseek Co-Op delegation is currently PAUSED via the toggle switch in the Deepseek Co-Op panel. Handle this task directly in Antigravity without calling DSH or OpenAI-compatible backends, or ask the user to re-enable Co-Op.",
    };
  }
  const { task, workspaceDir } = args || {};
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

  let activeBackend = settings.backend;
  if (args.backend !== undefined) {
    const requested = normalizeBackend(typeof args.backend === "string" ? args.backend.trim() : "");
    if (!requested) {
      return { error: "Error: 'backend' must be 'deepseek' or 'lmstudio'." };
    }
    activeBackend = requested;
  }

  const prefix = activeBackend === "lmstudio" ? "lms" : "dsh";
  const taskId = `${prefix}-${crypto.randomBytes(3).toString("hex")}`;
  const useWorktree = typeof args.worktree === "boolean" ? args.worktree : Boolean(settings.defaultWorktree);

  let worktreeMeta = null;
  let executionDir = workspaceDir;
  if (useWorktree) {
    const wt = await createTaskWorktree({
      workspaceDir,
      taskId,
      worktreeBaseDir: WORKTREES_DIR,
      baseRef: args.baseRef,
    });
    if (!wt.ok) {
      return { error: wt.error };
    }
    worktreeMeta = {
      enabled: true,
      repoRoot: wt.repoRoot,
      worktreePath: wt.worktreePath,
      executionDir: wt.executionDir,
      branch: wt.branch,
      baseCommit: wt.baseCommit,
      state: "active",
      summary: null,
    };
    executionDir = wt.executionDir;
  }

  const dispatchArgs = {
    ...args,
    workspaceDir: executionDir,
    originalWorkspaceDir: workspaceDir,
    taskId,
    worktreeMeta,
  };

  if (activeBackend === "lmstudio") {
    return startLmStudioTask(dispatchArgs, settings);
  }
  return await startDshProcess(dispatchArgs, settings);
}

function cancelTaskById(taskId) {
  const entry = tasks.get(taskId);
  if (!entry) return { found: false, message: `Task '${taskId}' not found.` };

  if (entry.status === "queued") {
    entry.status = "cancelled";
    if (typeof entry.queuedFinish === "function") {
      entry.queuedFinish();
    }
    return { found: true, message: `Cancelled queued task '${taskId}'.` };
  }

  if (entry.status !== "running") {
    return { found: true, message: `Task '${taskId}' is already ${entry.status}.` };
  }

  if (entry.backend === "lmstudio") {
    entry.cancelReason = "cancelled";
    entry.status = "cancelled";
    try {
      entry.abortController?.abort(new Error("Cancelled by user"));
    } catch {
      // ignore
    }
    return { found: true, message: `Cancelled LM Studio task '${taskId}'.` };
  }

  if (!entry.child) {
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

function formatEndpointLabel(presetId, baseUrl) {
  const clean = typeof presetId === "string" ? presetId.trim().toLowerCase() : "";
  if (clean && clean !== "lmstudio" && OPENAI_ENDPOINT_PRESETS[clean]) {
    return OPENAI_ENDPOINT_PRESETS[clean].label;
  }
  const detected = detectEndpointPreset(baseUrl);
  if (detected && detected !== "custom" && detected !== "lmstudio" && OPENAI_ENDPOINT_PRESETS[detected]) {
    return OPENAI_ENDPOINT_PRESETS[detected].label;
  }
  if (baseUrl && !parseLocalEndpoint(baseUrl).isLocal) {
    return "OpenAI-Compatible";
  }
  return "LM Studio";
}

function formatCompletedEntry(entry) {
  const parts = [];
  if (entry.stdout.trim()) parts.push(entry.stdout.trim());
  if (entry.stderr.trim()) parts.push(`[stderr]\n${entry.stderr.trim()}`);
  let output = parts.join("\n\n") || `(exit code ${entry.exitCode}, no output)`;
  if (entry.worktree) {
    const wt = entry.worktree;
    const count = wt.summary?.changedFiles?.length || 0;
    const statBlock = wt.summary?.diffStat ? `\n${wt.summary.diffStat}` : "";
    output += [
      "",
      "[Worktree Isolation]",
      `Branch: ${wt.branch} | Changed files: ${count} | Path: ${wt.worktreePath}${statBlock}`,
      `Next: Review with manage_worktree(taskId="${entry.id}", action="inspect"), then action="merge" or action="discard".`,
    ].join("\n");
  }
  const isError = entry.status !== "completed";
  const label = entry.backend === "lmstudio" ? formatEndpointLabel("", entry.provider) : "DSH";
  const prefix = isError ? `${label} task ${entry.id} ${entry.status} (exit code ${entry.exitCode})\n\n` : "";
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
      "Run a coding, test, or generation task synchronously using the configured Co-Op Subagent backend (DeepSeek Harness `dsh` or OpenAI-compatible endpoints such as LM Studio, Ollama, OpenRouter, or custom). Override `backend` per call to route explicitly between 'deepseek' and 'lmstudio', and pass `worktree: true` to isolate edits in a temporary Git branch.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "Task prompt or step-doc instruction for the Executor." },
        workspaceDir: { type: "string", description: "Absolute path to the target project workspace directory." },
        backend: {
          type: "string",
          enum: ["deepseek", "lmstudio"],
          description: "Optional backend override ('deepseek' for DSH or 'lmstudio' for OpenAI-compatible endpoints). Defaults to panel setting.",
        },
        model: {
          type: "string",
          description:
            "Optional model ID override (e.g. deepseek-flash or an OpenAI-compatible / LM Studio model ID).",
        },
        mode: {
          type: "string",
          enum: ["agent", "chat"],
          description: "OpenAI-compatible / LM Studio only: 'agent' (workspace file/command tools) or 'chat' (pure text/code generation).",
        },
        maxTurns: {
          type: "number",
          description: "OpenAI-compatible agent mode only: max tool-calling turns (1..30, default from settings).",
        },
        worktree: {
          type: "boolean",
          description: "Run the task in an isolated temporary Git worktree branch (`coop/<taskId>`) outside workspaceDir.",
        },
        baseRef: {
          type: "string",
          description: "Optional Git ref/branch/commit for worktree creation (defaults to HEAD).",
        },
        sessionId: { type: "string", description: "DeepSeek DSH only: optional session ID to resume." },
        jsonEvents: { type: "boolean", description: "DeepSeek DSH only: pass --json to dsh headless." },
      },
      required: ["task", "workspaceDir"],
    },
  },
  {
    name: "dispatch_dsh_task",
    description:
      "Start a DeepSeek Harness or OpenAI-compatible (LM Studio, Ollama, OpenRouter, custom) subagent task asynchronously in the background and immediately return a taskId. Poll with get_dsh_task_status, pass `worktree: true` for Git isolation, and monitor in the Co-Op panel.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "Task prompt or step-doc instruction for the Executor." },
        workspaceDir: { type: "string", description: "Absolute path to the target project workspace directory." },
        backend: {
          type: "string",
          enum: ["deepseek", "lmstudio"],
          description: "Optional backend override ('deepseek' for DSH or 'lmstudio' for OpenAI-compatible endpoints). Defaults to panel setting.",
        },
        model: { type: "string", description: "Optional model ID override." },
        mode: {
          type: "string",
          enum: ["agent", "chat"],
          description: "OpenAI-compatible / LM Studio only: 'agent' (workspace tools) or 'chat' (pure streaming generation).",
        },
        maxTurns: {
          type: "number",
          description: "OpenAI-compatible agent mode only: max tool-calling turns (1..30).",
        },
        worktree: {
          type: "boolean",
          description: "Run the task in an isolated temporary Git worktree branch (`coop/<taskId>`) outside workspaceDir.",
        },
        baseRef: {
          type: "string",
          description: "Optional Git ref/branch/commit for worktree creation (defaults to HEAD).",
        },
        sessionId: { type: "string", description: "DeepSeek DSH only: optional session ID to resume." },
        jsonEvents: { type: "boolean", description: "DeepSeek DSH only: pass --json to dsh headless." },
      },
      required: ["task", "workspaceDir"],
    },
  },
  {
    name: "manage_worktree",
    description:
      "Inspect, merge, or discard the temporary Git worktree created for an isolated Co-Op task.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "The taskId returned by run_dsh_task or dispatch_dsh_task." },
        action: {
          type: "string",
          enum: ["inspect", "merge", "discard"],
          description: "'inspect' shows git status and unified diff; 'merge' commits and merges into the main repo; 'discard' removes the worktree and branch.",
        },
      },
      required: ["taskId", "action"],
    },
  },
  {
    name: "get_dsh_task_status",
    description:
      "Check the status and output of an async DeepSeek (`dsh-*`) or OpenAI-compatible / LM Studio (`lms-*`) task by taskId, or list all recent Co-Op tasks if taskId is omitted.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Optional taskId returned by dispatch_dsh_task." },
      },
    },
  },
  {
    name: "cancel_dsh_task",
    description: "Cancel a queued or currently running background DeepSeek (`dsh-*`) or OpenAI-compatible / LM Studio (`lms-*`) task by taskId.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "The taskId to cancel." },
      },
      required: ["taskId"],
    },
  },
  {
    name: "list_lmstudio_models",
    description:
      "Check connectivity for the configured OpenAI-compatible endpoint or LM Studio (auto-starting localhost LM Studio via `lms server start` if enabled) and list available models.",
    inputSchema: {
      type: "object",
      properties: {
        baseUrl: {
          type: "string",
          description: "Optional OpenAI-compatible API base URL override (defaults to configured URL, e.g. http://127.0.0.1:1234/v1).",
        },
        providerPreset: {
          type: "string",
          description: "Optional endpoint preset ID (lmstudio, ollama, vllm, openrouter, siliconflow, deepseek-api, openai, custom).",
        },
        autoStart: {
          type: "boolean",
          description: "Optional override to auto-start localhost LM Studio server if offline (defaults to panel setting).",
        },
      },
    },
  },
  {
    name: "open_coop_settings",
    title: "Deepseek Co-Op",
    description:
      "Open the Deepseek Co-Op Orchestrator settings and task dashboard UI to switch between DeepSeek Harness and OpenAI-compatible backends (LM Studio, Ollama, OpenRouter, custom), configure Git worktree isolation, and manage tasks.",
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
    description: "App-only: fetch current Co-Op settings and recent task list.",
    inputSchema: { type: "object", properties: {} },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "app_list_dsh_catalog",
    description: "App-only: discover all registered and configurable DSH providers and their models.",
    inputSchema: {
      type: "object",
      properties: {
        dshBin: { type: "string" },
        dshHome: { type: "string" },
        forceRefresh: { type: "boolean" },
      },
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "app_list_lmstudio_models",
    description: "App-only: fetch models from the configured OpenAI-compatible / LM Studio endpoint.",
    inputSchema: {
      type: "object",
      properties: {
        baseUrl: { type: "string" },
        providerPreset: { type: "string" },
        autoStart: { type: "boolean" },
      },
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "app_save_settings",
    description: "App-only: save Co-Op Executor backend, model, worktree, and runtime settings.",
    inputSchema: {
      type: "object",
      properties: {
        backend: { type: "string", enum: ["deepseek", "lmstudio"] },
        model: { type: "string" },
        provider: { type: "string" },
        timeoutSeconds: { type: "number" },
        defaultWorktree: { type: "boolean" },
        dshHome: { type: "string" },
        dshBin: { type: "string" },
        apiKey: { type: "string" },
        lmstudioPreset: { type: "string" },
        lmstudioBaseUrl: { type: "string" },
        lmstudioModel: { type: "string" },
        lmstudioMode: { type: "string", enum: ["agent", "chat"] },
        lmstudioMaxTurns: { type: "number" },
        lmstudioSerialQueue: { type: "boolean" },
        lmstudioAutoStart: { type: "boolean" },
        lmstudioApiKey: { type: "string" },
        clearLmstudioApiKey: { type: "boolean" },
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
    name: "app_save_lmstudio_api_key",
    description: "App-only: write or clear LMSTUDIO_API_KEY in the plugin .lmstudio.env file for OpenAI-compatible endpoints.",
    inputSchema: {
      type: "object",
      properties: {
        apiKey: { type: "string" },
        clear: { type: "boolean" },
      },
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "app_manage_worktree",
    description: "App-only: merge or discard a finished task worktree from the UI.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        action: { type: "string", enum: ["merge", "discard"] },
      },
      required: ["taskId", "action"],
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "app_cancel_task",
    description: "App-only: cancel a queued or running task from the UI.",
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
        serverInfo: { name: "dsh-mcp-server", version: "0.3.5" },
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
        const started = await startCoopTask(args);
        if (started.error) {
          sendResult(id, { isError: true, content: [{ type: "text", text: started.error }] });
          return;
        }
        const done = await started.entry.donePromise;
        sendResult(id, formatCompletedEntry(done));
      } else if (name === "dispatch_dsh_task") {
        const started = await startCoopTask(args);
        if (started.error) {
          sendResult(id, { isError: true, content: [{ type: "text", text: started.error }] });
          return;
        }
        const summary = serializeTask(started.entry);
        const label = summary.backend === "lmstudio" ? formatEndpointLabel("", summary.provider) : "DSH";
        const wtNote = summary.worktree ? ` [worktree: ${summary.worktree.branch}]` : "";
        sendResult(id, {
          content: [
            {
              type: "text",
              text: `Dispatched ${label} task ${summary.id} (status: ${summary.status}, model: ${summary.model})${wtNote} in ${summary.workspaceDir}. Poll with get_dsh_task_status.`,
            },
          ],
          structuredContent: summary,
        });
      } else if (name === "manage_worktree") {
        const taskId = typeof args.taskId === "string" ? args.taskId.trim() : "";
        const action = typeof args.action === "string" ? args.action.trim() : "";
        const entry = tasks.get(taskId);
        if (!entry) {
          sendResult(id, {
            isError: true,
            content: [{ type: "text", text: `Task '${args.taskId}' not found.` }],
          });
          return;
        }
        if (!entry.worktree) {
          sendResult(id, {
            isError: true,
            content: [{ type: "text", text: `Task '${taskId}' did not use Git worktree isolation.` }],
          });
          return;
        }
        if (action === "inspect") {
          const res = await inspectTaskWorktree(entry.worktree);
          const text = res.ok
            ? [
                `Worktree for task ${taskId} (${entry.worktree.branch}, state: ${entry.worktree.state})`,
                `Path: ${entry.worktree.worktreePath}`,
                `Changed files (${res.changedFiles.length}): ${res.changedFiles.join(", ") || "(none)"}`,
                res.statusShort ? `\nStatus:\n${res.statusShort}` : "",
                res.diff ? `\nDiff:\n${res.diff}` : "",
              ]
                .filter(Boolean)
                .join("\n")
            : res.error || `Failed to inspect worktree (state: ${entry.worktree.state}).`;
          sendResult(id, {
            isError: !res.ok,
            content: [{ type: "text", text }],
            structuredContent: {
              taskId,
              action: "inspect",
              worktree: serializeTask(entry).worktree,
              ...res,
            },
          });
          return;
        }
        if (action !== "merge" && action !== "discard") {
          sendResult(id, {
            isError: true,
            content: [{ type: "text", text: "Invalid action. Must be 'inspect', 'merge', or 'discard'." }],
          });
          return;
        }
        if (entry.status === "running" || entry.status === "queued") {
          sendResult(id, {
            isError: true,
            content: [{ type: "text", text: `Cannot ${action} worktree while task '${taskId}' is ${entry.status}.` }],
          });
          return;
        }
        if (entry.worktree.state !== "ready") {
          sendResult(id, {
            isError: true,
            content: [{ type: "text", text: `Worktree for task '${taskId}' is already ${entry.worktree.state}.` }],
          });
          return;
        }
        const res =
          action === "merge"
            ? await mergeTaskWorktree(entry.worktree)
            : await discardTaskWorktree(entry.worktree);
        if (res.ok) {
          entry.worktree.state = action === "merge" ? (res.merged ? "merged" : "discarded") : "discarded";
        }
        sendResult(id, {
          isError: !res.ok,
          content: [{ type: "text", text: res.ok ? res.message : res.error }],
          structuredContent: {
            taskId,
            action,
            worktree: serializeTask(entry).worktree,
            ...res,
          },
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
      } else if (name === "app_list_dsh_catalog") {
        const settings = loadSettings();
        const targetBin = typeof args.dshBin === "string" && args.dshBin.trim() ? args.dshBin.trim() : settings.dshBin;
        const targetHome =
          typeof args.dshHome === "string" && args.dshHome.trim() ? args.dshHome.trim() : settings.dshHome;
        const result = await discoverDshCatalog({
          dshBin: targetBin,
          dshHome: targetHome,
          forceRefresh: Boolean(args.forceRefresh),
        });
        const activeCount = result.providers.filter((p) => p.active).length;
        const modelCount = result.providers.reduce((sum, p) => sum + (Array.isArray(p.models) ? p.models.length : 0), 0);
        const text = result.ok
          ? `Discovered ${result.providers.length} DSH provider(s) (${activeCount} active) and ${modelCount} model(s).`
          : `Failed to discover DSH catalog: ${result.error}`;
        sendResult(id, {
          isError: false,
          content: [{ type: "text", text }],
          structuredContent: result,
        });
      } else if (name === "list_lmstudio_models" || name === "app_list_lmstudio_models") {
        const settings = loadSettings();
        const targetUrl =
          typeof args.baseUrl === "string" && args.baseUrl.trim() ? args.baseUrl.trim() : settings.lmstudioBaseUrl;
        const targetPreset =
          normalizePreset(args.providerPreset) ||
          (targetUrl !== settings.lmstudioBaseUrl ? detectEndpointPreset(targetUrl) : settings.lmstudioPreset);
        const shouldAutoStart =
          typeof args.autoStart === "boolean" ? args.autoStart : settings.lmstudioAutoStart !== false;
        const result = await ensureLmStudioServer({
          baseUrl: targetUrl,
          apiKey: getLmStudioApiKey(),
          providerPreset: targetPreset,
          autoStart: shouldAutoStart,
        });
        const endpointLabel = formatEndpointLabel(targetPreset, result.baseUrl);
        const startedTag = result.autoStarted ? " (auto-started)" : "";
        const text = result.ok
          ? result.models.length
            ? `${endpointLabel} (${result.baseUrl})${startedTag} loaded models:\n${result.models.map((m) => `- ${m.id}`).join("\n")}`
            : `${endpointLabel} (${result.baseUrl})${startedTag} is reachable, but no models are currently listed.`
          : `Failed to reach ${endpointLabel} (${result.baseUrl}): ${result.error}`;
        sendResult(id, {
          isError: name === "list_lmstudio_models" ? !result.ok : false,
          content: [{ type: "text", text }],
          structuredContent: result,
        });
      } else if (name === "open_coop_settings" || name === "app_get_state") {
        const state = getAppState();
        const s = state.settings;
        const activeDesc =
          s.backend === "lmstudio"
            ? `LM Studio (${s.lmstudioModel || "auto"}, ${s.lmstudioMode})`
            : `DeepSeek (${s.model}, ${s.provider})`;
        sendResult(id, {
          content: [
            {
              type: "text",
              text: `Deepseek Co-Op [${s.enabled ? "ON" : "PAUSED"}] Active backend: ${activeDesc}. Recent tasks: ${state.tasks.length}.`,
            },
          ],
          structuredContent: state,
        });
      } else if (name === "app_save_settings") {
        const updated = saveSettings(args);
        if (typeof args.apiKey === "string" && args.apiKey.trim()) {
          writeDotEnvApiKey(updated.dshHome, args.apiKey);
        }
        if (args.clearLmstudioApiKey) {
          writeLmStudioApiKey("");
        } else if (typeof args.lmstudioApiKey === "string" && args.lmstudioApiKey.trim()) {
          writeLmStudioApiKey(args.lmstudioApiKey);
        }
        const state = getAppState();
        const summaryModel =
          updated.backend === "lmstudio" ? updated.lmstudioModel || "auto" : updated.model;
        sendResult(id, {
          content: [
            {
              type: "text",
              text: `Saved settings. Active backend: ${updated.backend} (${summaryModel})`,
            },
          ],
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
        invalidateDshCatalogCache(targetHome);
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
      } else if (name === "app_save_lmstudio_api_key") {
        if (args.clear) {
          writeLmStudioApiKey("");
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
          writeLmStudioApiKey(key);
        }
        const state = getAppState();
        sendResult(id, {
          content: [
            {
              type: "text",
              text: args.clear
                ? "Cleared LMSTUDIO_API_KEY from plugin .lmstudio.env."
                : "Configured LMSTUDIO_API_KEY in plugin .lmstudio.env.",
            },
          ],
          structuredContent: state,
        });
      } else if (name === "app_manage_worktree") {
        const taskId = typeof args.taskId === "string" ? args.taskId.trim() : "";
        const action = typeof args.action === "string" ? args.action.trim() : "";
        const entry = tasks.get(taskId);
        if (!entry || !entry.worktree) {
          sendResult(id, {
            isError: true,
            content: [{ type: "text", text: `Worktree for task '${args.taskId}' not found.` }],
            structuredContent: getAppState(),
          });
          return;
        }
        if (action !== "merge" && action !== "discard") {
          sendResult(id, {
            isError: true,
            content: [{ type: "text", text: "Invalid action. Must be 'merge' or 'discard'." }],
            structuredContent: getAppState(),
          });
          return;
        }
        if (entry.status === "running" || entry.status === "queued") {
          sendResult(id, {
            isError: true,
            content: [{ type: "text", text: `Cannot ${action} worktree while task '${taskId}' is ${entry.status}.` }],
            structuredContent: getAppState(),
          });
          return;
        }
        if (entry.worktree.state !== "ready") {
          sendResult(id, {
            isError: true,
            content: [{ type: "text", text: `Worktree for task '${taskId}' is already ${entry.worktree.state}.` }],
            structuredContent: getAppState(),
          });
          return;
        }
        const res =
          action === "merge"
            ? await mergeTaskWorktree(entry.worktree)
            : await discardTaskWorktree(entry.worktree);
        if (res.ok) {
          entry.worktree.state = action === "merge" ? (res.merged ? "merged" : "discarded") : "discarded";
        }
        sendResult(id, {
          isError: !res.ok,
          content: [{ type: "text", text: res.ok ? res.message : res.error }],
          structuredContent: {
            ...getAppState(),
            worktreeActionResult: res,
          },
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
