import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  detectEndpointPreset,
  ensureLmStudioServer,
  normalizeBaseUrl,
  resolveSafeWorkspacePath,
  shouldAutoStartLms,
} from "../skills/dsh-delegate/scripts/lmstudio-runner.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.resolve(__dirname, "../skills/dsh-delegate/scripts/dsh-mcp-server.mjs");

function createMcpClient(dataDir, extraEnv = {}) {
  const child = spawn(process.execPath, [SERVER_PATH, `--data-dir=${dataDir}`], {
    env: { ...process.env, ...extraEnv },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  const pending = new Map();
  let nextId = 1;
  let stderrLog = "";

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || "RPC error"));
      else resolve(msg.result);
    }
  });

  child.stderr.on("data", (chunk) => {
    stderrLog += chunk.toString("utf8");
  });

  function request(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP request '${method}' timed out. stderr: ${stderrLog}`));
      }, 15000);
      pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  function callTool(name, args = {}) {
    return request("tools/call", { name, arguments: args });
  }

  async function close() {
    rl.close();
    try {
      child.stdin.end();
    } catch {
      // ignore
    }
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once("close", resolve));
    }
  }

  return { request, callTool, close };
}

function sendSseChunks(res, chunks) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  for (const chunk of chunks) {
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

function createMockLmStudioServer(handler) {
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) {
      body += chunk.toString("utf8");
    }
    const parsedBody = body ? JSON.parse(body) : null;
    await handler(req, res, parsedBody);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        close: () =>
          new Promise((resClose) => {
            server.closeAllConnections?.();
            server.close(() => resClose());
          }),
      });
    });
  });
}

test("normalizeBaseUrl and resolveSafeWorkspacePath handle edge cases and symlink/path escapes", (t) => {
  assert.equal(normalizeBaseUrl(""), "http://127.0.0.1:1234/v1");
  assert.equal(normalizeBaseUrl("http://127.0.0.1:1234"), "http://127.0.0.1:1234/v1");
  assert.equal(normalizeBaseUrl("http://localhost:1234/v1/"), "http://localhost:1234/v1");
  assert.equal(normalizeBaseUrl("http://localhost:1234/v1/chat/completions"), "http://localhost:1234/v1");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "coop-path-test-"));
  const wsDir = path.join(tmpRoot, "workspace");
  fs.mkdirSync(wsDir, { recursive: true });
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const safe = resolveSafeWorkspacePath(wsDir, "src/index.js");
  assert.ok(safe.endsWith(path.join("workspace", "src", "index.js")));

  assert.throws(() => resolveSafeWorkspacePath(wsDir, "../outside.txt"), /escapes workspaceDir/);
  assert.throws(() => resolveSafeWorkspacePath(wsDir, path.join(tmpRoot, "outside.txt")), /escapes workspaceDir/);
});

test("MCP server end-to-end: tools, model discovery, chat/agent execution, sandbox, serial queue, pause, persistence", async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "coop-e2e-"));
  const dataDir = path.join(tmpRoot, "data");
  const wsDir = path.join(tmpRoot, "workspace");
  const outsideFile = path.join(tmpRoot, "outside.txt");
  const escapeFile = path.join(tmpRoot, "escape.txt");
  fs.mkdirSync(wsDir, { recursive: true });
  fs.writeFileSync(path.join(wsDir, "sample.txt"), "hello world\nline two\n", "utf8");
  fs.writeFileSync(outsideFile, "TOP_SECRET_OUTSIDE", "utf8");

  let activeMode = "normal";
  let slowRequestAborted = false;
  let capturedToolMessages = [];

  const mockLms = await createMockLmStudioServer(async (req, res, body) => {
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          data: [
            { id: "qwen3-14b-instruct", owned_by: "lmstudio" },
            { id: "gpt-oss-20b", owned_by: "lmstudio" },
          ],
        })
      );
      return;
    }

    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      if (activeMode === "slow") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "working..." } }] })}\n\n`);
        res.on("close", () => {
          if (!res.writableEnded) {
            slowRequestAborted = true;
          }
        });
        return;
      }

      if (activeMode === "chat") {
        sendSseChunks(res, [
          { choices: [{ delta: { content: "Hello " } }] },
          { choices: [{ delta: { content: "from LM Studio!" }, finish_reason: "stop" }] },
        ]);
        return;
      }

      if (activeMode === "agent") {
        const toolCount = body.messages.filter((m) => m.role === "tool").length;
        if (toolCount === 0) {
          sendSseChunks(res, [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      { index: 0, id: "tc_1", type: "function", function: { name: "list_files", arguments: '{"dir":"."}' } },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            },
          ]);
          return;
        }
        if (toolCount === 1) {
          sendSseChunks(res, [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "tc_2",
                        type: "function",
                        function: { name: "read_file", arguments: '{"path":"sample.txt","start_line":1,"end_line":2}' },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            },
          ]);
          return;
        }
        if (toolCount === 2) {
          sendSseChunks(res, [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "tc_3",
                        type: "function",
                        function: {
                          name: "edit_file",
                          arguments: JSON.stringify({
                            path: "sample.txt",
                            target: "hello world",
                            replacement: "hello lmstudio",
                          }),
                        },
                      },
                      {
                        index: 1,
                        id: "tc_4",
                        type: "function",
                        function: {
                          name: "write_file",
                          arguments: JSON.stringify({ path: "created.txt", content: "created by local agent\n" }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            },
          ]);
          return;
        }
        if (toolCount === 4) {
          sendSseChunks(res, [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "tc_5",
                        type: "function",
                        function: {
                          name: "run_command",
                          arguments: JSON.stringify({ command: "node -e \"console.log('cmd_ok')\"" }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            },
          ]);
          return;
        }
        const lastTool = body.messages[body.messages.length - 1]?.content || "";
        sendSseChunks(res, [
          {
            choices: [
              {
                delta: { content: `Agent done. Command output saw: ${lastTool.includes("cmd_ok") ? "cmd_ok" : "missing"}` },
                finish_reason: "stop",
              },
            ],
          },
        ]);
        return;
      }

      if (activeMode === "sandbox") {
        const toolMsgs = body.messages.filter((m) => m.role === "tool");
        if (toolMsgs.length === 0) {
          sendSseChunks(res, [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "sb_1",
                        type: "function",
                        function: { name: "read_file", arguments: '{"path":"../outside.txt"}' },
                      },
                      {
                        index: 1,
                        id: "sb_2",
                        type: "function",
                        function: { name: "write_file", arguments: '{"path":"../escape.txt","content":"pwned"}' },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            },
          ]);
          return;
        }
        capturedToolMessages = toolMsgs.map((m) => m.content);
        sendSseChunks(res, [{ choices: [{ delta: { content: "Sandbox test finished." }, finish_reason: "stop" }] }]);
        return;
      }
    }

    res.writeHead(404);
    res.end();
  });

  let client = createMcpClient(dataDir);
  t.after(async () => {
    await client.close();
    await mockLms.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  // 1. Initialize, tools/list, resources/list, resources/read
  const init = await client.request("initialize", { protocolVersion: "2024-11-05" });
  assert.equal(init.serverInfo.version, "0.3.5");

  const toolsRes = await client.request("tools/list");
  const toolNames = toolsRes.tools.map((x) => x.name);
  assert.ok(toolNames.includes("list_lmstudio_models"));
  assert.ok(toolNames.includes("app_list_lmstudio_models"));
  const runTool = toolsRes.tools.find((x) => x.name === "run_dsh_task");
  assert.deepEqual(runTool.inputSchema.properties.backend.enum, ["deepseek", "lmstudio"]);

  const resList = await client.request("resources/list");
  assert.equal(resList.resources[0].uri, "ui://dsh-coop/settings.html");
  const resRead = await client.request("resources/read", { uri: "ui://dsh-coop/settings.html" });
  assert.ok(resRead.contents[0].text.includes("LM Studio"));

  // 2. list_lmstudio_models (reachable & offline)
  const listOk = await client.callTool("list_lmstudio_models", { baseUrl: mockLms.baseUrl });
  assert.equal(listOk.isError, false, listOk.content?.[0]?.text);
  assert.equal(listOk.structuredContent.models.length, 2);
  assert.equal(listOk.structuredContent.models[0].id, "qwen3-14b-instruct");

  const listOffline = await client.callTool("app_list_lmstudio_models", {
    baseUrl: "http://127.0.0.1:1/v1",
    autoStart: false,
  });
  assert.equal(listOffline.structuredContent.ok, false);
  assert.match(listOffline.structuredContent.error, /ECONNREFUSED|not running|fetch failed/i);

  // Save LM Studio settings via app_save_settings
  const saved = await client.callTool("app_save_settings", {
    backend: "lmstudio",
    lmstudioBaseUrl: mockLms.baseUrl,
    lmstudioModel: "",
    lmstudioMode: "agent",
    lmstudioMaxTurns: 12,
    lmstudioSerialQueue: true,
  });
  assert.equal(saved.structuredContent.settings.backend, "lmstudio");
  assert.equal(saved.structuredContent.settings.lmstudioMaxTurns, 12);

  // 3. run_dsh_task in chat mode (auto picks first loaded model)
  activeMode = "chat";
  const chatRes = await client.callTool("run_dsh_task", {
    task: "Say hello",
    workspaceDir: wsDir,
    backend: "lmstudio",
    mode: "chat",
  });
  assert.equal(chatRes.isError, false);
  assert.ok(chatRes.content[0].text.includes("Hello from LM Studio!"));
  assert.equal(chatRes.structuredContent.backend, "lmstudio");
  assert.equal(chatRes.structuredContent.model, "qwen3-14b-instruct");

  // 4. run_dsh_task in agent mode (5 tools + actual file edits + command)
  activeMode = "agent";
  const agentRes = await client.callTool("run_dsh_task", {
    task: "Inspect and update sample.txt, write created.txt, and run check",
    workspaceDir: wsDir,
    backend: "lmstudio",
    mode: "agent",
  });
  assert.equal(agentRes.isError, false);
  assert.ok(agentRes.content[0].text.includes("cmd_ok"));
  assert.equal(fs.readFileSync(path.join(wsDir, "sample.txt"), "utf8"), "hello lmstudio\nline two\n");
  assert.equal(fs.readFileSync(path.join(wsDir, "created.txt"), "utf8"), "created by local agent\n");

  // 5. Workspace sandbox enforcement
  activeMode = "sandbox";
  const sandboxRes = await client.callTool("run_dsh_task", {
    task: "Attempt to read/write outside workspace",
    workspaceDir: wsDir,
    backend: "lmstudio",
    mode: "agent",
  });
  assert.equal(sandboxRes.isError, false);
  assert.equal(capturedToolMessages.length, 2);
  assert.ok(capturedToolMessages[0].includes("Access denied"));
  assert.ok(!capturedToolMessages[0].includes("TOP_SECRET_OUTSIDE"));
  assert.ok(capturedToolMessages[1].includes("Access denied"));
  assert.equal(fs.existsSync(escapeFile), false);

  // 6. Async dispatch + Single-GPU Serial Queue + cancel queued & running tasks
  activeMode = "slow";
  const d1 = await client.callTool("dispatch_dsh_task", {
    task: "Slow task 1",
    workspaceDir: wsDir,
    backend: "lmstudio",
    mode: "chat",
  });
  const d2 = await client.callTool("dispatch_dsh_task", {
    task: "Slow task 2",
    workspaceDir: wsDir,
    backend: "lmstudio",
    mode: "chat",
  });
  assert.equal(d1.structuredContent.status, "running");
  assert.equal(d2.structuredContent.status, "queued");

  const c2 = await client.callTool("cancel_dsh_task", { taskId: d2.structuredContent.id });
  assert.equal(c2.isError, false);
  const s2 = await client.callTool("get_dsh_task_status", { taskId: d2.structuredContent.id });
  assert.equal(s2.structuredContent.status, "cancelled");

  const c1 = await client.callTool("cancel_dsh_task", { taskId: d1.structuredContent.id });
  assert.equal(c1.isError, false);
  await new Promise((r) => setTimeout(r, 150));
  const s1 = await client.callTool("get_dsh_task_status", { taskId: d1.structuredContent.id });
  assert.equal(s1.structuredContent.status, "cancelled");
  assert.equal(slowRequestAborted, true);

  // 7. Pause switch blocks LM Studio calls
  await client.callTool("app_save_settings", { enabled: false });
  const pausedRes = await client.callTool("run_dsh_task", {
    task: "Should be blocked",
    workspaceDir: wsDir,
    backend: "lmstudio",
  });
  assert.equal(pausedRes.isError, true);
  assert.ok(pausedRes.content[0].text.includes("PAUSED"));

  // 8. Settings persistence across server restart
  await client.callTool("app_save_settings", {
    enabled: true,
    backend: "lmstudio",
    lmstudioModel: "gpt-oss-20b",
    lmstudioMode: "chat",
    lmstudioMaxTurns: 7,
    lmstudioSerialQueue: false,
    lmstudioAutoStart: false,
  });
  await client.close();

  client = createMcpClient(dataDir);
  const stateAfterRestart = await client.callTool("app_get_state");
  const ps = stateAfterRestart.structuredContent.settings;
  assert.equal(ps.backend, "lmstudio");
  assert.equal(ps.lmstudioBaseUrl, mockLms.baseUrl);
  assert.equal(ps.lmstudioModel, "gpt-oss-20b");
  assert.equal(ps.lmstudioMode, "chat");
  assert.equal(ps.lmstudioMaxTurns, 7);
  assert.equal(ps.lmstudioSerialQueue, false);
  assert.equal(ps.lmstudioAutoStart, false);
});

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

test("ensureLmStudioServer auto-starts offline localhost LM Studio via lms server start", async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "coop-autostart-"));
  const dataDir = path.join(tmpRoot, "data");
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}/v1`;

  const daemonScript = path.join(tmpRoot, "stub-daemon.mjs");
  const lmsStub = path.join(tmpRoot, "stub-lms.mjs");

  fs.writeFileSync(
    daemonScript,
    `import http from "node:http";
const port = Number(process.argv[2]);
const srv = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/v1/models") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: "gemma-4-12b-it-qat", owned_by: "lmstudio" }] }));
    return;
  }
  if (req.method === "POST" && req.url === "/__shutdown") {
    res.writeHead(200);
    res.end("bye");
    srv.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 100);
    return;
  }
  res.writeHead(404);
  res.end();
});
srv.listen(port, "127.0.0.1");
`,
    "utf8"
  );

  fs.writeFileSync(
    lmsStub,
    `import { spawn } from "node:child_process";
const args = process.argv.slice(2);
const portIdx = args.indexOf("--port");
const port = portIdx >= 0 ? args[portIdx + 1] : "1234";
if (args[0] === "server" && args[1] === "start") {
  const child = spawn(process.execPath, [${JSON.stringify(daemonScript)}, port], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  process.exit(0);
}
process.exit(1);
`,
    "utf8"
  );

  const client = createMcpClient(dataDir, { LMS_BIN: lmsStub });
  t.after(async () => {
    try {
      await fetch(`http://127.0.0.1:${port}/__shutdown`, { method: "POST" });
    } catch {
      // ignore
    }
    await client.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  // Verify direct helper skips auto-start when disabled
  const disabledRes = await ensureLmStudioServer({
    baseUrl,
    autoStart: false,
    lmsBin: lmsStub,
  });
  assert.equal(disabledRes.ok, false);
  assert.equal(disabledRes.autoStarted, false);
  assert.match(disabledRes.error, /ECONNREFUSED/);

  // Verify MCP list_lmstudio_models triggers auto-start and discovers the loaded model
  const autoRes = await client.callTool("list_lmstudio_models", {
    baseUrl,
    autoStart: true,
  });
  assert.equal(autoRes.isError, false, autoRes.content?.[0]?.text);
  assert.equal(autoRes.structuredContent.ok, true);
  assert.equal(autoRes.structuredContent.autoStarted, true);
  assert.equal(autoRes.structuredContent.models[0].id, "gemma-4-12b-it-qat");
  assert.ok(autoRes.content[0].text.includes("auto-started"));

  // Verify EACCES from lms server start produces actionable port-change hint
  const eaccesStub = path.join(tmpRoot, "stub-eacces.mjs");
  const blockedPort = await getFreePort();
  fs.writeFileSync(
    eaccesStub,
    `console.error("Error: listen EACCES: permission denied 127.0.0.1:" + process.argv[process.argv.indexOf("--port") + 1]);
process.exit(1);
`,
    "utf8"
  );
  const eaccesRes = await ensureLmStudioServer({
    baseUrl: `http://127.0.0.1:${blockedPort}/v1`,
    autoStart: true,
    lmsBin: eaccesStub,
  });
  assert.equal(eaccesRes.ok, false);
  assert.match(eaccesRes.error, /EACCES/i);
  assert.match(eaccesRes.error, /12340/);
});

test("app_list_dsh_catalog discovers providers and models via probe patch, caches results, and handles errors", async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "coop-dsh-catalog-"));
  const dataDir = path.join(tmpRoot, "data");
  const dshHome = path.join(tmpRoot, "dsh-home");
  const countFile = path.join(tmpRoot, "invocations.txt");
  const stubScript = path.join(tmpRoot, "stub-dsh.mjs");

  fs.writeFileSync(
    stubScript,
    `import fs from "node:fs";
const args = process.argv.slice(2);
const countFile = ${JSON.stringify(countFile)};
const prev = fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, "utf8")) : 0;
fs.writeFileSync(countFile, String(prev + 1), "utf8");

if (process.env.STUB_DSH_FAIL === "1") {
  console.error("simulated dsh failure");
  process.exit(1);
}

const patchIdx = args.indexOf("--patch");
if (args[0] !== "headless" || patchIdx < 0 || !args[patchIdx + 1]) {
  console.error("unexpected args: " + args.join(" "));
  process.exit(2);
}
const patchText = fs.readFileSync(args[patchIdx + 1], "utf8");
if (!patchText.includes("dsh-catalog-probe.mjs")) {
  console.error("missing probe script in patch");
  process.exit(3);
}

const payload = {
  providers: [
    {
      id: "deepseek-official",
      name: "DeepSeek API",
      active: true,
      models: [
        { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash" },
        { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro" },
      ],
    },
    {
      id: "dsh-opencode-go",
      name: "DSH OpenCode Go",
      active: true,
      models: [{ id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" }],
    },
    { id: "anthropic", name: "anthropic", active: false, models: [] },
  ],
};
console.log("__DSH_CATALOG_JSON__" + JSON.stringify(payload));
`,
    "utf8"
  );

  let dshBin;
  if (process.platform === "win32") {
    dshBin = path.join(tmpRoot, "stub-dsh.cmd");
    fs.writeFileSync(dshBin, `@echo off\r\n"${process.execPath}" "${stubScript}" %*\r\n`, "utf8");
  } else {
    dshBin = path.join(tmpRoot, "stub-dsh.sh");
    fs.writeFileSync(dshBin, `#!/bin/sh\nexec "${process.execPath}" "${stubScript}" "$@"\n`, {
      encoding: "utf8",
      mode: 0o755,
    });
  }

  const client = createMcpClient(dataDir);
  t.after(async () => {
    await client.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const first = await client.callTool("app_list_dsh_catalog", { dshBin, dshHome });
  assert.equal(first.isError, false);
  assert.equal(first.structuredContent.ok, true);
  assert.equal(first.structuredContent.providers.length, 3);
  assert.equal(first.structuredContent.providers[0].id, "deepseek-official");
  assert.equal(first.structuredContent.providers[1].models[0].id, "deepseek-v4.1-flash");
  assert.equal(Number(fs.readFileSync(countFile, "utf8")), 1);

  // Cached call should not re-invoke dsh
  const second = await client.callTool("app_list_dsh_catalog", { dshBin, dshHome });
  assert.equal(second.structuredContent.ok, true);
  assert.equal(second.structuredContent.cached, true);
  assert.equal(Number(fs.readFileSync(countFile, "utf8")), 1);

  // forceRefresh bypasses cache
  const refreshed = await client.callTool("app_list_dsh_catalog", { dshBin, dshHome, forceRefresh: true });
  assert.equal(refreshed.structuredContent.ok, true);
  assert.notEqual(refreshed.structuredContent.cached, true);
  assert.equal(Number(fs.readFileSync(countFile, "utf8")), 2);

  // Saving or clearing the API key invalidates the cached catalog for that dshHome
  await client.callTool("app_save_api_key", { apiKey: "sk-test-catalog-invalidate", dshHome });
  const afterKeySave = await client.callTool("app_list_dsh_catalog", { dshBin, dshHome });
  assert.equal(afterKeySave.structuredContent.ok, true);
  assert.notEqual(afterKeySave.structuredContent.cached, true);
  assert.equal(Number(fs.readFileSync(countFile, "utf8")), 3);

  await client.callTool("app_save_api_key", { clear: true, dshHome });
  const afterKeyClear = await client.callTool("app_list_dsh_catalog", { dshBin, dshHome });
  assert.equal(afterKeyClear.structuredContent.ok, true);
  assert.notEqual(afterKeyClear.structuredContent.cached, true);
  assert.equal(Number(fs.readFileSync(countFile, "utf8")), 4);

  // Error handling on non-zero exit
  const failClient = createMcpClient(dataDir, { STUB_DSH_FAIL: "1" });
  t.after(() => failClient.close());
  const failed = await failClient.callTool("app_list_dsh_catalog", { dshBin, dshHome, forceRefresh: true });
  assert.equal(failed.isError, false);
  assert.equal(failed.structuredContent.ok, false);
  assert.match(failed.structuredContent.error, /simulated dsh failure/);
});

test("Git worktree isolation isolates edits, supports inspect/merge/discard, and rejects non-git directories", async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "coop-worktree-"));
  const dataDir = path.join(tmpRoot, "data");
  const repoDir = path.join(tmpRoot, "repo");
  const nonGitDir = path.join(tmpRoot, "not-git");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(nonGitDir, { recursive: true });

  const runGitSync = (args, cwd = repoDir) =>
    execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true });

  runGitSync(["init"]);
  runGitSync(["config", "user.name", "Test User"]);
  runGitSync(["config", "user.email", "test@example.com"]);
  runGitSync(["config", "core.autocrlf", "false"]);
  fs.writeFileSync(path.join(repoDir, "app.txt"), "original content\n", "utf8");
  runGitSync(["add", "app.txt"]);
  runGitSync(["commit", "-m", "initial commit"]);

  let round = 1;
  const mockServer = await createMockLmStudioServer(async (req, res, body) => {
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "worktree-coder" }] }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      const toolCount = body.messages.filter((m) => m.role === "tool").length;
      if (toolCount === 0 && round === 1) {
        sendSseChunks(res, [
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "wt_1",
                      type: "function",
                      function: {
                        name: "edit_file",
                        arguments: JSON.stringify({
                          path: "app.txt",
                          target: "original content",
                          replacement: "updated in worktree",
                        }),
                      },
                    },
                    {
                      index: 1,
                      id: "wt_2",
                      type: "function",
                      function: {
                        name: "write_file",
                        arguments: JSON.stringify({
                          path: "new.txt",
                          content: "created in worktree\n",
                        }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
          },
        ]);
        return;
      }
      if (toolCount === 0 && round === 2) {
        sendSseChunks(res, [
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "wt_3",
                      type: "function",
                      function: {
                        name: "write_file",
                        arguments: JSON.stringify({
                          path: "discarded.txt",
                          content: "should not land in main repo\n",
                        }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
          },
        ]);
        return;
      }
      sendSseChunks(res, [{ choices: [{ delta: { content: "Worktree task completed." }, finish_reason: "stop" }] }]);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const client = createMcpClient(dataDir);
  t.after(async () => {
    await client.close();
    await mockServer.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  await client.callTool("app_save_settings", {
    backend: "lmstudio",
    lmstudioBaseUrl: mockServer.baseUrl,
    lmstudioMode: "agent",
  });

  // 1. Non-git directory is rejected cleanly when worktree: true
  const nonGitRes = await client.callTool("run_dsh_task", {
    task: "Should fail without git",
    workspaceDir: nonGitDir,
    backend: "lmstudio",
    worktree: true,
  });
  assert.equal(nonGitRes.isError, true);
  assert.match(nonGitRes.content[0].text, /Git repository/i);

  // 2. First isolated task modifies app.txt and adds new.txt only inside worktree
  const task1 = await client.callTool("run_dsh_task", {
    task: "Update app.txt and create new.txt",
    workspaceDir: repoDir,
    backend: "lmstudio",
    worktree: true,
  });
  assert.equal(task1.isError, false, task1.content?.[0]?.text);
  const wt1 = task1.structuredContent.worktree;
  assert.ok(wt1);
  assert.equal(wt1.state, "ready");
  assert.ok(wt1.branch.startsWith("coop/lms-"));
  assert.ok(wt1.changedFiles.includes("app.txt"));
  assert.ok(wt1.changedFiles.includes("new.txt"));
  assert.equal(fs.existsSync(wt1.worktreePath), true);

  // Main repo remains untouched until merge
  assert.equal(fs.readFileSync(path.join(repoDir, "app.txt"), "utf8"), "original content\n");
  assert.equal(fs.existsSync(path.join(repoDir, "new.txt")), false);

  // Inspect diff before merge
  const inspectRes = await client.callTool("manage_worktree", {
    taskId: task1.structuredContent.id,
    action: "inspect",
  });
  assert.equal(inspectRes.isError, false);
  assert.ok(inspectRes.structuredContent.diff.includes("updated in worktree"));

  // Merge worktree changes into main repo and clean up
  const mergeRes = await client.callTool("manage_worktree", {
    taskId: task1.structuredContent.id,
    action: "merge",
  });
  assert.equal(mergeRes.isError, false, mergeRes.content?.[0]?.text);
  assert.equal(mergeRes.structuredContent.worktree.state, "merged");
  assert.equal(fs.readFileSync(path.join(repoDir, "app.txt"), "utf8"), "updated in worktree\n");
  assert.equal(fs.readFileSync(path.join(repoDir, "new.txt"), "utf8"), "created in worktree\n");
  assert.equal(fs.existsSync(wt1.worktreePath), false);
  assert.equal(runGitSync(["branch", "--list", wt1.branch]).trim(), "");

  // 3. Second isolated task discarded via UI app_manage_worktree leaves main repo untouched
  round = 2;
  const task2 = await client.callTool("run_dsh_task", {
    task: "Write discarded.txt",
    workspaceDir: repoDir,
    backend: "lmstudio",
    worktree: true,
  });
  assert.equal(task2.isError, false, task2.content?.[0]?.text);
  const wt2 = task2.structuredContent.worktree;
  assert.equal(wt2.state, "ready");
  assert.equal(fs.existsSync(path.join(repoDir, "discarded.txt")), false);

  const discardRes = await client.callTool("app_manage_worktree", {
    taskId: task2.structuredContent.id,
    action: "discard",
  });
  assert.equal(discardRes.isError, false);
  assert.equal(fs.existsSync(path.join(repoDir, "discarded.txt")), false);
  assert.equal(fs.existsSync(wt2.worktreePath), false);
  assert.equal(runGitSync(["branch", "--list", wt2.branch]).trim(), "");
});

test("Universal OpenAI-compatible backend supports Bearer API keys, presets, Ollama auto-start bypass, and persistence", async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "coop-openai-compat-"));
  const dataDir = path.join(tmpRoot, "data");
  const wsDir = path.join(tmpRoot, "workspace");
  fs.mkdirSync(wsDir, { recursive: true });

  const mockAuthServer = await createMockLmStudioServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer sk-remote-test-9999") {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
      return;
    }
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "deepseek/deepseek-chat" }] }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      sendSseChunks(res, [
        { choices: [{ delta: { content: "Authenticated OK" }, finish_reason: "stop" }] },
      ]);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  // Ensure Ollama / non-LM-Studio presets do NOT invoke lms server start even with autoStart: true
  const lmsMarker = path.join(tmpRoot, "lms-invoked.txt");
  const lmsSpy = path.join(tmpRoot, "spy-lms.mjs");
  fs.writeFileSync(
    lmsSpy,
    `import fs from "node:fs";
fs.writeFileSync(${JSON.stringify(lmsMarker)}, "invoked", "utf8");
process.exit(1);
`,
    "utf8"
  );

  const unusedPort = await getFreePort();
  assert.equal(detectEndpointPreset("http://localhost:11434/v1"), "ollama");
  assert.equal(shouldAutoStartLms("http://127.0.0.1:11434/v1", "ollama"), false);
  assert.equal(shouldAutoStartLms("https://openrouter.ai/api/v1", "openrouter"), false);

  const ollamaRes = await ensureLmStudioServer({
    baseUrl: `http://127.0.0.1:${unusedPort}/v1`,
    providerPreset: "ollama",
    autoStart: true,
    lmsBin: lmsSpy,
  });
  assert.equal(ollamaRes.ok, false);
  assert.equal(ollamaRes.autoStarted, false);
  assert.equal(fs.existsSync(lmsMarker), false);

  let client = createMcpClient(dataDir);
  t.after(async () => {
    await client.close();
    await mockAuthServer.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  // Configure Bearer API key and verify masked state
  const keySaved = await client.callTool("app_save_lmstudio_api_key", {
    apiKey: "sk-remote-test-9999",
  });
  assert.notEqual(keySaved.isError, true);
  assert.equal(keySaved.structuredContent.lmstudioApiKeyStatus.configured, true);
  assert.equal(keySaved.structuredContent.lmstudioApiKeyStatus.masked, "sk-****9999");

  await client.callTool("app_save_settings", {
    backend: "lmstudio",
    lmstudioPreset: "openrouter",
    lmstudioBaseUrl: mockAuthServer.baseUrl,
    lmstudioMode: "chat",
    defaultWorktree: true,
  });

  const modelsRes = await client.callTool("list_lmstudio_models", {
    baseUrl: mockAuthServer.baseUrl,
    providerPreset: "openrouter",
  });
  assert.equal(modelsRes.isError, false, modelsRes.content?.[0]?.text);
  assert.equal(modelsRes.structuredContent.models[0].id, "deepseek/deepseek-chat");

  const chatRes = await client.callTool("run_dsh_task", {
    task: "Ping with Bearer token",
    workspaceDir: wsDir,
    backend: "lmstudio",
    mode: "chat",
    worktree: false,
  });
  assert.equal(chatRes.isError, false, chatRes.content?.[0]?.text);
  assert.ok(chatRes.content[0].text.includes("Authenticated OK"));

  // Clearing API key causes 401 with actionable API key error
  const keyCleared = await client.callTool("app_save_lmstudio_api_key", { clear: true });
  assert.equal(keyCleared.structuredContent.lmstudioApiKeyStatus.configured, false);

  const unauthRes = await client.callTool("list_lmstudio_models", {
    baseUrl: mockAuthServer.baseUrl,
    providerPreset: "openrouter",
    autoStart: false,
  });
  assert.equal(unauthRes.isError, true);
  assert.match(unauthRes.content[0].text, /401/);
  assert.match(unauthRes.content[0].text, /check API key/i);

  // Verify lmstudioPreset and defaultWorktree persist across restart
  await client.close();
  client = createMcpClient(dataDir);
  const stateAfterRestart = await client.callTool("app_get_state");
  assert.equal(stateAfterRestart.structuredContent.settings.lmstudioPreset, "openrouter");
  assert.equal(stateAfterRestart.structuredContent.settings.defaultWorktree, true);
});
