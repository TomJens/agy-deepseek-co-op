import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  ensureLmStudioServer,
  normalizeBaseUrl,
  resolveSafeWorkspacePath,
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
  assert.equal(init.serverInfo.version, "0.3.0");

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

  // Error handling on non-zero exit
  const failClient = createMcpClient(dataDir, { STUB_DSH_FAIL: "1" });
  t.after(() => failClient.close());
  const failed = await failClient.callTool("app_list_dsh_catalog", { dshBin, dshHome, forceRefresh: true });
  assert.equal(failed.isError, false);
  assert.equal(failed.structuredContent.ok, false);
  assert.match(failed.structuredContent.error, /simulated dsh failure/);
});
