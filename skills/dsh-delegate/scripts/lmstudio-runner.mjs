import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_LMSTUDIO_BASE_URL = "http://127.0.0.1:1234/v1";

export const OPENAI_ENDPOINT_PRESETS = {
  lmstudio: {
    id: "lmstudio",
    label: "LM Studio",
    baseUrl: DEFAULT_LMSTUDIO_BASE_URL,
    isLocal: true,
    supportsLmsAutoStart: true,
  },
  ollama: {
    id: "ollama",
    label: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    isLocal: true,
    supportsLmsAutoStart: false,
  },
  vllm: {
    id: "vllm",
    label: "vLLM / llama.cpp",
    baseUrl: "http://127.0.0.1:8000/v1",
    isLocal: true,
    supportsLmsAutoStart: false,
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    isLocal: false,
    supportsLmsAutoStart: false,
  },
  siliconflow: {
    id: "siliconflow",
    label: "SiliconFlow",
    baseUrl: "https://api.siliconflow.cn/v1",
    isLocal: false,
    supportsLmsAutoStart: false,
  },
  "deepseek-api": {
    id: "deepseek-api",
    label: "DeepSeek API",
    baseUrl: "https://api.deepseek.com/v1",
    isLocal: false,
    supportsLmsAutoStart: false,
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    isLocal: false,
    supportsLmsAutoStart: false,
  },
};

const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist"]);
const MAX_LIST_FILES = 200;
const MAX_READ_LINES = 250;
const MAX_READ_BYTES = 24 * 1024;
const MAX_COMMAND_OUTPUT_CHARS = 12 * 1024;

export function normalizeBaseUrl(raw) {
  let text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return DEFAULT_LMSTUDIO_BASE_URL;

  text = text.replace(/\/+$/, "");
  text = text.replace(/\/(?:chat\/completions|models)$/i, "");
  text = text.replace(/\/+$/, "");

  try {
    const parsed = new URL(text);
    const pathname = parsed.pathname.replace(/\/+$/, "");
    if (!pathname || pathname === "/") {
      parsed.pathname = "/v1";
    } else {
      parsed.pathname = pathname;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    if (!/\/v\d+$/i.test(text)) {
      return `${text}/v1`;
    }
    return text;
  }
}

function buildAuthHeaders(apiKey, extra = {}) {
  const headers = { ...extra };
  const cleanKey = typeof apiKey === "string" ? apiKey.trim() : "";
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  return headers;
}

function linkAbortSignals(outerSignal, timeoutMs) {
  const controller = new AbortController();
  let timer = null;
  let onOuterAbort = null;

  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason || new Error("Aborted"));
    } else {
      onOuterAbort = () => controller.abort(outerSignal.reason || new Error("Aborted"));
      outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }

  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => {
      controller.abort(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
  }

  const cleanup = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (outerSignal && onOuterAbort) {
      outerSignal.removeEventListener("abort", onOuterAbort);
      onOuterAbort = null;
    }
  };

  return { signal: controller.signal, cleanup };
}

function formatFetchError(err, baseUrl = "") {
  const msg = err?.message || "Failed to connect to API endpoint";
  const code = err?.cause?.code || err?.code || "";
  const causeMsg = err?.cause?.message || "";
  if (code === "ECONNREFUSED") {
    const { isLocal } = baseUrl ? parseLocalEndpoint(baseUrl) : { isLocal: true };
    if (isLocal) {
      return `${msg} (ECONNREFUSED: local server at ${baseUrl || "endpoint"} is not running)`;
    }
    return `${msg} (ECONNREFUSED)`;
  }
  const detail = [code, causeMsg && causeMsg !== msg ? causeMsg : ""].filter(Boolean).join(": ");
  return detail ? `${msg} (${detail})` : msg;
}

export function parseLocalEndpoint(baseUrl) {
  const normalized = normalizeBaseUrl(baseUrl);
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    const isLocal = host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 1234;
    return { isLocal, port: Number.isFinite(port) && port > 0 ? port : 1234 };
  } catch {
    return { isLocal: false, port: 1234 };
  }
}

function canonicalEndpointForCompare(baseUrl) {
  const normalized = normalizeBaseUrl(baseUrl);
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "::1" || host === "[::1]") {
      parsed.hostname = "127.0.0.1";
    }
    return parsed.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return normalized.toLowerCase();
  }
}

export function detectEndpointPreset(baseUrl) {
  const target = canonicalEndpointForCompare(baseUrl);
  for (const preset of Object.values(OPENAI_ENDPOINT_PRESETS)) {
    if (canonicalEndpointForCompare(preset.baseUrl) === target) {
      return preset.id;
    }
  }
  return "custom";
}

export function shouldAutoStartLms(baseUrl, providerPreset = "") {
  if (!parseLocalEndpoint(baseUrl).isLocal) return false;
  const preset = typeof providerPreset === "string" ? providerPreset.trim().toLowerCase() : "";
  if (
    preset === "ollama" ||
    preset === "vllm" ||
    preset === "openrouter" ||
    preset === "siliconflow" ||
    preset === "deepseek-api" ||
    preset === "openai"
  ) {
    return false;
  }
  if (preset === "lmstudio") {
    return true;
  }
  const detected = detectEndpointPreset(baseUrl);
  if (detected === "ollama" || detected === "vllm") {
    return false;
  }
  return true;
}

function resolveLmsBin(customBin = "") {
  const explicit = typeof customBin === "string" ? customBin.trim() : "";
  if (explicit) return explicit;
  const envBin = (process.env.LMS_BIN || "").trim();
  if (envBin) return envBin;
  const homeBin = path.join(
    os.homedir(),
    ".lmstudio",
    "bin",
    process.platform === "win32" ? "lms.exe" : "lms"
  );
  if (fs.existsSync(homeBin)) return homeBin;
  return "lms";
}

function startLmStudioServer({ baseUrl, lmsBin = "", timeoutMs = 12000 }) {
  const { port } = parseLocalEndpoint(baseUrl);
  const bin = resolveLmsBin(lmsBin);
  const lmsArgs = ["server", "start", "--port", String(port)];

  let cmd = bin;
  let args = lmsArgs;
  if (/\.(mjs|cjs|js)$/i.test(bin)) {
    cmd = process.execPath;
    args = [bin, ...lmsArgs];
  } else if (process.platform === "win32" && (/\.(cmd|bat)$/i.test(bin) || !bin.includes(path.sep))) {
    cmd = "cmd.exe";
    args = ["/d", "/c", bin, ...lmsArgs];
  }

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;

    const child = spawn(cmd, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      done({ ok: false, stdout, stderr, error: `lms server start timed out after ${Math.round(timeoutMs / 1000)}s` });
    }, timeoutMs);

    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      done({ ok: false, stdout, stderr, error: `Failed to run '${bin}': ${err.message}` });
    });
    child.on("close", (code) => {
      if (code === 0) {
        done({ ok: true, stdout, stderr });
      } else {
        const msg = (stderr || stdout || `exit code ${code}`).trim();
        if (/EACCES/i.test(msg)) {
          done({
            ok: false,
            stdout,
            stderr,
            error: `Port ${port} is blocked by OS (EACCES, often reserved by Windows Hyper-V/WSL). Switch Base URL to another port such as http://127.0.0.1:12340/v1 (${msg})`,
          });
          return;
        }
        done({ ok: false, stdout, stderr, error: `lms server start failed (${msg})` });
      }
    });
  });
}

export async function listLmStudioModels({ baseUrl, apiKey = "", timeoutMs = 5000 } = {}) {
  const normalized = normalizeBaseUrl(baseUrl);
  const { signal, cleanup } = linkAbortSignals(null, timeoutMs);
  try {
    const res = await fetch(`${normalized}/models`, {
      method: "GET",
      headers: buildAuthHeaders(apiKey),
      signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const authHint = res.status === 401 || res.status === 403 ? " (check API key)" : "";
      return {
        ok: false,
        baseUrl: normalized,
        models: [],
        error: `HTTP ${res.status}${authHint}${body ? `: ${body.slice(0, 200)}` : ""}`,
      };
    }
    const json = await res.json();
    const rawList = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
    const models = rawList
      .map((item) => ({
        id: typeof item?.id === "string" ? item.id.trim() : "",
        ownedBy: typeof item?.owned_by === "string" ? item.owned_by : "",
      }))
      .filter((item) => Boolean(item.id));
    return { ok: true, baseUrl: normalized, models };
  } catch (err) {
    return {
      ok: false,
      baseUrl: normalized,
      models: [],
      error: formatFetchError(err, normalized),
    };
  } finally {
    cleanup();
  }
}

export async function ensureLmStudioServer({
  baseUrl,
  apiKey = "",
  autoStart = true,
  lmsBin = "",
  providerPreset = "",
  onLog = () => {},
  probeTimeoutMs = 3000,
  waitReadyMs = 8000,
} = {}) {
  const normalized = normalizeBaseUrl(baseUrl);
  const initialProbe = await listLmStudioModels({ baseUrl: normalized, apiKey, timeoutMs: probeTimeoutMs });
  if (initialProbe.ok) {
    return { ...initialProbe, autoStarted: false };
  }

  if (!autoStart || !shouldAutoStartLms(normalized, providerPreset)) {
    return { ...initialProbe, autoStarted: false };
  }

  onLog(`[LM Studio] Local server offline at ${normalized}, attempting auto-start via lms...\n`);
  const startRes = await startLmStudioServer({ baseUrl: normalized, lmsBin });

  const deadline = Date.now() + waitReadyMs;
  let lastProbe = initialProbe;
  while (Date.now() <= deadline) {
    lastProbe = await listLmStudioModels({ baseUrl: normalized, apiKey, timeoutMs: 2000 });
    if (lastProbe.ok) {
      onLog(`[LM Studio] Local server auto-started at ${normalized}.\n`);
      return { ...lastProbe, autoStarted: true };
    }
    if (!startRes.ok) {
      break;
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  const combinedError = !startRes.ok
    ? /EACCES/i.test(startRes.error || "")
      ? startRes.error
      : `${initialProbe.error}; ${startRes.error}`
    : `${lastProbe.error}; auto-start ran but server did not become ready within ${Math.round(waitReadyMs / 1000)}s`;
  return {
    ok: false,
    baseUrl: normalized,
    models: [],
    autoStarted: false,
    error: combinedError,
  };
}

function isWithinDirectory(rootReal, candidateReal) {
  const rel = path.relative(rootReal, candidateReal);
  if (!rel) return true;
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return false;
  }
  return true;
}

export function resolveSafeWorkspacePath(workspaceDir, targetPath) {
  if (typeof workspaceDir !== "string" || !workspaceDir.trim()) {
    throw new Error("Invalid workspaceDir");
  }
  if (typeof targetPath !== "string" || !targetPath.trim()) {
    throw new Error("Path must be a non-empty string");
  }

  const workspaceReal = fs.realpathSync(workspaceDir);
  const candidate = path.isAbsolute(targetPath.trim())
    ? path.resolve(targetPath.trim())
    : path.resolve(workspaceReal, targetPath.trim());

  if (!isWithinDirectory(workspaceReal, candidate)) {
    throw new Error(`Access denied: '${targetPath}' escapes workspaceDir.`);
  }

  // Walk up to the nearest existing ancestor so symlinked folders cannot escape the workspace.
  let probe = candidate;
  const suffixParts = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    suffixParts.unshift(path.basename(probe));
    probe = parent;
  }

  const ancestorReal = fs.realpathSync(probe);
  if (!isWithinDirectory(workspaceReal, ancestorReal)) {
    throw new Error(`Access denied: '${targetPath}' resolves outside workspaceDir via symlink.`);
  }

  return path.join(ancestorReal, ...suffixParts);
}

function listWorkspaceFiles(workspaceDir, dirArg = ".", maxDepthArg = 4) {
  const rootReal = fs.realpathSync(workspaceDir);
  const startDir = resolveSafeWorkspacePath(workspaceDir, dirArg || ".");
  const stat = fs.statSync(startDir);
  if (!stat.isDirectory()) {
    throw new Error(`'${dirArg}' is not a directory.`);
  }

  const maxDepth = Math.max(1, Math.min(10, Number(maxDepthArg) || 4));
  const results = [];
  let truncated = false;

  function walk(currentDir, depth) {
    if (results.length >= MAX_LIST_FILES) {
      truncated = true;
      return;
    }
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (results.length >= MAX_LIST_FILES) {
        truncated = true;
        return;
      }
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(currentDir, entry.name);
      const rel = path.relative(rootReal, full).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        results.push(`${rel}/`);
        if (depth < maxDepth) {
          walk(full, depth + 1);
        }
      } else {
        results.push(rel);
      }
    }
  }

  walk(startDir, 1);
  if (!results.length) return "(empty directory)";
  return truncated ? `${results.join("\n")}\n... (truncated at ${MAX_LIST_FILES} entries)` : results.join("\n");
}

function readWorkspaceFile(workspaceDir, filePath, startLineArg, endLineArg) {
  const safePath = resolveSafeWorkspacePath(workspaceDir, filePath);
  const stat = fs.statSync(safePath);
  if (!stat.isFile()) {
    throw new Error(`'${filePath}' is not a file.`);
  }
  const content = fs.readFileSync(safePath, "utf8");
  const lines = content.split(/\r?\n/);
  const startLine = Math.max(1, Number(startLineArg) || 1);
  const requestedEnd = Number(endLineArg) || startLine + MAX_READ_LINES - 1;
  const clampedEnd = Math.min(lines.length, Math.max(startLine, Math.min(requestedEnd, startLine + MAX_READ_LINES - 1)));

  const slice = lines.slice(startLine - 1, clampedEnd);
  let text = slice.map((line, idx) => `${startLine + idx}: ${line}`).join("\n");
  let byteTruncated = false;
  if (Buffer.byteLength(text, "utf8") > MAX_READ_BYTES) {
    while (Buffer.byteLength(text, "utf8") > MAX_READ_BYTES && text.length > 0) {
      text = text.slice(0, Math.floor(text.length * 0.85));
    }
    byteTruncated = true;
  }

  const header = `File: ${filePath} (lines ${startLine}-${clampedEnd} of ${lines.length})`;
  const footer =
    clampedEnd < lines.length || byteTruncated
      ? `\n... (truncated; pass start_line=${clampedEnd + 1} to read more)`
      : "";
  return `${header}\n${text}${footer}`;
}

function writeWorkspaceFile(workspaceDir, filePath, content) {
  if (typeof content !== "string") {
    throw new Error("'content' must be a string.");
  }
  const safePath = resolveSafeWorkspacePath(workspaceDir, filePath);
  fs.mkdirSync(path.dirname(safePath), { recursive: true });
  fs.writeFileSync(safePath, content, "utf8");
  const lines = content ? content.split(/\r?\n/).length : 0;
  return `Wrote ${filePath} (${Buffer.byteLength(content, "utf8")} bytes, ${lines} lines).`;
}

function editWorkspaceFile(workspaceDir, filePath, target, replacement) {
  if (typeof target !== "string" || !target.length) {
    throw new Error("'target' must be a non-empty string.");
  }
  if (typeof replacement !== "string") {
    throw new Error("'replacement' must be a string.");
  }
  const safePath = resolveSafeWorkspacePath(workspaceDir, filePath);
  const original = fs.readFileSync(safePath, "utf8");

  let normalizedTarget = target;
  let count = original.split(normalizedTarget).length - 1;
  if (count === 0 && original.includes("\r\n") && !target.includes("\r\n")) {
    const crlfTarget = target.replace(/\n/g, "\r\n");
    const crlfCount = original.split(crlfTarget).length - 1;
    if (crlfCount > 0) {
      normalizedTarget = crlfTarget;
      count = crlfCount;
    }
  }

  if (count === 0) {
    throw new Error(`Target snippet not found in '${filePath}'. Ensure exact whitespace match.`);
  }
  if (count > 1) {
    throw new Error(`Target snippet matched ${count} occurrences in '${filePath}'. Provide more surrounding context.`);
  }

  const normalizedReplacement =
    normalizedTarget !== target && !replacement.includes("\r\n")
      ? replacement.replace(/\n/g, "\r\n")
      : replacement;
  const updated = original.replace(normalizedTarget, () => normalizedReplacement);
  fs.writeFileSync(safePath, updated, "utf8");
  return `Edited ${filePath} (1 replacement applied).`;
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === "win32") {
    try {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.unref();
      return;
    } catch {
      // fall through
    }
  }
  try {
    child.kill("SIGKILL");
  } catch {
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
}

function runWorkspaceCommand(workspaceDir, command, timeoutSecondsArg, signal) {
  if (typeof command !== "string" || !command.trim()) {
    throw new Error("'command' must be a non-empty string.");
  }
  if (signal?.aborted) {
    throw new Error("Task cancelled.");
  }

  const timeoutSec = Math.max(5, Math.min(60, Math.round(Number(timeoutSecondsArg) || 30)));
  const shellBin = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
  const shellArgs = process.platform === "win32" ? ["/d", "/c", command] : ["-c", command];

  return new Promise((resolve) => {
    const child = spawn(shellBin, shellArgs, {
      cwd: workspaceDir,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const appendCap = (buf, chunk) => {
      const next = buf + chunk.toString("utf8");
      return next.length > MAX_COMMAND_OUTPUT_CHARS ? next.slice(-MAX_COMMAND_OUTPUT_CHARS) : next;
    };

    const done = (exitCode, suffix = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal && onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
      const parts = [`Exit code: ${exitCode}`];
      if (stdout.trim()) parts.push(`STDOUT:\n${stdout.trim()}`);
      if (stderr.trim()) parts.push(`STDERR:\n${stderr.trim()}`);
      if (suffix) parts.push(suffix);
      resolve(parts.join("\n\n"));
    };

    const timer = setTimeout(() => {
      killProcessTree(child);
      done(124, `Command timed out after ${timeoutSec}s.`);
    }, timeoutSec * 1000);

    const onAbort = () => {
      killProcessTree(child);
      done(130, "Command aborted because task was cancelled or timed out.");
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    child.stdout.on("data", (chunk) => {
      stdout = appendCap(stdout, chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr = appendCap(stderr, chunk);
    });
    child.on("error", (err) => {
      done(1, `Spawn error: ${err.message}`);
    });
    child.on("close", (code) => {
      done(code ?? 1);
    });
  });
}

const AGENT_TOOLS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List files and directories inside the workspace.",
      parameters: {
        type: "object",
        properties: {
          dir: { type: "string", description: "Relative path inside workspace (default '.')." },
          max_depth: { type: "number", description: "Max recursion depth 1..10 (default 4)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read lines from a file inside the workspace (1-based line numbers).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to workspace." },
          start_line: { type: "number", description: "1-based start line (default 1)." },
          end_line: { type: "number", description: "1-based inclusive end line." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a file inside the workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to workspace." },
          content: { type: "string", description: "Complete UTF-8 file content." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "Replace a single exact substring in an existing workspace file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to workspace." },
          target: { type: "string", description: "Exact unique text block to replace." },
          replacement: { type: "string", description: "Replacement text." },
        },
        required: ["path", "target", "replacement"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "Run a shell command inside the workspace root (e.g. tests, linter, syntax check).",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to execute." },
          timeout_seconds: { type: "number", description: "Timeout in seconds (5..60, default 30)." },
        },
        required: ["command"],
      },
    },
  },
];

async function executeAgentTool(name, rawArgs, workspaceDir, signal) {
  let args;
  try {
    args = typeof rawArgs === "string" && rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch (err) {
    return `Tool argument JSON parse error for '${name}': ${err.message}. Return valid JSON arguments.`;
  }

  try {
    if (name === "list_files") {
      return listWorkspaceFiles(workspaceDir, args.dir, args.max_depth);
    }
    if (name === "read_file") {
      return readWorkspaceFile(workspaceDir, args.path, args.start_line, args.end_line);
    }
    if (name === "write_file") {
      return writeWorkspaceFile(workspaceDir, args.path, args.content);
    }
    if (name === "edit_file") {
      return editWorkspaceFile(workspaceDir, args.path, args.target, args.replacement);
    }
    if (name === "run_command") {
      return await runWorkspaceCommand(workspaceDir, args.command, args.timeout_seconds, signal);
    }
    return `Unknown tool '${name}'. Available tools: list_files, read_file, write_file, edit_file, run_command.`;
  } catch (err) {
    return `Tool '${name}' error: ${err?.message || String(err)}`;
  }
}

async function streamChatCompletion({ baseUrl, apiKey, payload, signal, onTextDelta, onReasoningStart }) {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: buildAuthHeaders(apiKey, { "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    const authHint = res.status === 401 || res.status === 403 ? " (check API key)" : "";
    throw new Error(`OpenAI-compatible API HTTP ${res.status}${authHint}: ${errBody.slice(0, 400) || res.statusText}`);
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("text/event-stream")) {
    const data = await res.json();
    const choice = data?.choices?.[0];
    const msg = choice?.message || {};
    const text = typeof msg.content === "string" ? msg.content : "";
    if (text && onTextDelta) onTextDelta(text);
    const toolCalls = Array.isArray(msg.tool_calls)
      ? msg.tool_calls.map((tc, idx) => ({
          id: tc.id || `call_0_${idx}`,
          type: "function",
          function: {
            name: tc.function?.name || "",
            arguments: typeof tc.function?.arguments === "string" ? tc.function.arguments : "{}",
          },
        }))
      : [];
    return { content: text, toolCalls, finishReason: choice?.finish_reason || "stop" };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let content = "";
  let finishReason = null;
  let sawReasoning = false;
  const toolCallMap = new Map();

  const processLine = (rawLine) => {
    const line = rawLine.replace(/\r$/, "");
    if (!line || line.startsWith(":")) return;
    if (!line.startsWith("data:")) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === "[DONE]") return;

    let parsed;
    try {
      parsed = JSON.parse(dataStr);
    } catch {
      return;
    }

    const choice = parsed?.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;

    const delta = choice.delta || choice.message || {};
    if (typeof delta.reasoning_content === "string" && delta.reasoning_content && !sawReasoning) {
      sawReasoning = true;
      if (onReasoningStart) onReasoningStart();
    }

    if (typeof delta.content === "string" && delta.content) {
      content += delta.content;
      if (onTextDelta) onTextDelta(delta.content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (let i = 0; i < delta.tool_calls.length; i++) {
        const tc = delta.tool_calls[i];
        const idx = Number.isInteger(tc.index) ? tc.index : i;
        let acc = toolCallMap.get(idx);
        if (!acc) {
          acc = {
            id: tc.id || "",
            type: "function",
            function: { name: "", arguments: "" },
          };
          toolCallMap.set(idx, acc);
        }
        if (tc.id) acc.id = tc.id;
        if (tc.function?.name) acc.function.name += tc.function.name;
        if (typeof tc.function?.arguments === "string") {
          acc.function.arguments += tc.function.arguments;
        }
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        processLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split("\n")) {
        processLine(line);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const toolCalls = Array.from(toolCallMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([idx, tc]) => ({
      id: tc.id || `call_stream_${idx}`,
      type: "function",
      function: tc.function,
    }));

  return { content, toolCalls, finishReason: finishReason || "stop" };
}

function summarizeToolCall(name, rawArgs) {
  let detail = "";
  try {
    const parsed = typeof rawArgs === "string" && rawArgs.trim() ? JSON.parse(rawArgs) : {};
    if (parsed.path) detail = parsed.path;
    else if (parsed.dir) detail = parsed.dir;
    else if (parsed.command) detail = parsed.command.slice(0, 60);
  } catch {
    detail = "";
  }
  return detail ? `${name}(${detail})` : `${name}()`;
}

function formatEndpointLogLabel(endpoint, baseUrl, providerPreset) {
  const presetKey = typeof providerPreset === "string" ? providerPreset.trim().toLowerCase() : "";
  if (presetKey && OPENAI_ENDPOINT_PRESETS[presetKey]) {
    return OPENAI_ENDPOINT_PRESETS[presetKey].label;
  }
  const detected = detectEndpointPreset(baseUrl);
  if (detected && detected !== "custom" && OPENAI_ENDPOINT_PRESETS[detected]) {
    return OPENAI_ENDPOINT_PRESETS[detected].label;
  }
  return endpoint.isLocal ? "LM Studio" : "OpenAI-Compatible";
}

export async function runLmStudioTask({
  task,
  workspaceDir,
  baseUrl = DEFAULT_LMSTUDIO_BASE_URL,
  model = "",
  apiKey = "",
  providerPreset = "",
  mode = "agent",
  maxTurns = 10,
  autoStart = true,
  lmsBin = "",
  timeoutMs = 300000,
  signal,
  onLog = () => {},
  onErrLog = () => {},
}) {
  if (typeof task !== "string" || !task.trim()) {
    throw new Error("'task' must be a non-empty string.");
  }
  if (typeof workspaceDir !== "string" || !workspaceDir.trim()) {
    throw new Error("'workspaceDir' must be a non-empty path.");
  }

  const normalizedUrl = normalizeBaseUrl(baseUrl);
  const endpoint = parseLocalEndpoint(normalizedUrl);
  const endpointLabel = formatEndpointLogLabel(endpoint, normalizedUrl, providerPreset);
  const { signal: combinedSignal, cleanup } = linkAbortSignals(signal, timeoutMs);

  try {
    const explicitModel =
      typeof model === "string" && model.trim() && model.trim().toLowerCase() !== "auto" ? model.trim() : "";
    let resolvedModel = explicitModel;

    if (endpoint.isLocal || !explicitModel) {
      const ensured = await ensureLmStudioServer({
        baseUrl: normalizedUrl,
        apiKey,
        autoStart,
        lmsBin,
        providerPreset,
        onLog,
      });
      if (!ensured.ok) {
        throw new Error(`Cannot reach API endpoint at ${normalizedUrl}: ${ensured.error}`);
      }
      if (!resolvedModel) {
        if (!ensured.models.length) {
          throw new Error(`No models listed at ${normalizedUrl}. Load a model or enter a Model ID explicitly.`);
        }
        resolvedModel = ensured.models[0].id;
      }
    }

    const activeMode = mode === "chat" ? "chat" : "agent";
    const clampedMaxTurns = Math.max(1, Math.min(30, Math.round(Number(maxTurns) || 10)));

    if (activeMode === "chat") {
      onLog(`[${endpointLabel} · chat · ${resolvedModel}]\n`);
      const messages = [
        {
          role: "system",
          content:
            "You are a focused coding subagent. Complete the requested generation, refactoring, or analysis directly and accurately without filler.",
        },
        { role: "user", content: task },
      ];
      const result = await streamChatCompletion({
        baseUrl: normalizedUrl,
        apiKey,
        payload: { model: resolvedModel, messages, stream: true },
        signal: combinedSignal,
        onTextDelta: (delta) => onLog(delta),
        onReasoningStart: () => onLog("[thinking...]\n"),
      });
      return { exitCode: 0, finalText: result.content, turns: 1, model: resolvedModel };
    }

    const messages = [
      {
        role: "system",
        content: [
          "You are a focused coding subagent operating inside the workspace directory.",
          `Workspace root: ${workspaceDir}`,
          "Use the provided tools to inspect files, make minimal targeted edits, and verify with run_command when requested.",
          "Stay strictly within the workspace, avoid guessing file contents, and summarize the exact files changed and checks run at the end.",
        ].join("\n"),
      },
      { role: "user", content: task },
    ];

    let lastContent = "";
    for (let turn = 1; turn <= clampedMaxTurns; turn++) {
      if (combinedSignal.aborted) {
        throw new Error(combinedSignal.reason?.message || "Aborted");
      }

      let wroteHeader = false;
      const result = await streamChatCompletion({
        baseUrl: normalizedUrl,
        apiKey,
        payload: {
          model: resolvedModel,
          messages,
          tools: AGENT_TOOLS,
          tool_choice: "auto",
          stream: true,
        },
        signal: combinedSignal,
        onReasoningStart: () => {
          onLog(`[turn ${turn}] [thinking...]\n`);
        },
        onTextDelta: (delta) => {
          if (!wroteHeader) {
            wroteHeader = true;
            onLog(`[turn ${turn}] `);
          }
          onLog(delta);
        },
      });

      if (wroteHeader && !result.content.endsWith("\n")) {
        onLog("\n");
      }
      if (result.content) {
        lastContent = result.content;
      }

      if (!result.toolCalls.length) {
        return { exitCode: 0, finalText: lastContent, turns: turn, model: resolvedModel };
      }

      messages.push({
        role: "assistant",
        content: result.content || null,
        tool_calls: result.toolCalls,
      });

      for (const tc of result.toolCalls) {
        const fnName = tc.function?.name || "";
        const fnArgs = tc.function?.arguments || "{}";
        onLog(`[turn ${turn}] tool: ${summarizeToolCall(fnName, fnArgs)}\n`);
        const toolResult = await executeAgentTool(fnName, fnArgs, workspaceDir, combinedSignal);
        const preview = toolResult.length > 220 ? toolResult.slice(0, 220).replace(/\r?\n/g, " ") + "..." : toolResult.replace(/\r?\n/g, " ");
        onLog(`[turn ${turn}] result: ${preview}\n`);
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: toolResult,
        });
      }
    }

    onErrLog(`Reached maxTurns (${clampedMaxTurns}) before final completion.\n`);
    return {
      exitCode: 0,
      finalText: lastContent,
      turns: clampedMaxTurns,
      model: resolvedModel,
      maxTurnsReached: true,
    };
  } finally {
    cleanup();
  }
}
