import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DSH_BIN = process.env.DSH_BIN?.trim() || "dsh";
const DSH_HOME = process.env.DSH_HOME?.trim() || path.join(os.homedir(), ".dsh-headless");
const PATCH_PATH = path.resolve(__dirname, "../resources/headless-safe.patch.yml");
const TIMEOUT_MS = Number(process.env.DSH_TIMEOUT_MS) || 5 * 60 * 1000;

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function sendResult(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function hasDotEnvApiKey(dshHome) {
  const dotEnvPath = path.join(dshHome, ".env");
  try {
    const content = fs.readFileSync(dotEnvPath, "utf8");
    return /^\s*DEEPSEEK_API_KEY\s*=\s*\S+/m.test(content);
  } catch {
    return false;
  }
}

function spawnDsh(args, cwd, env) {
  const options = {
    cwd,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  };

  // On Windows, `dsh` / `dsh.cmd` is typically a batch shim and requires cmd.exe.
  if (process.platform === "win32") {
    return spawn("cmd.exe", ["/d", "/c", DSH_BIN, ...args], options);
  }
  return spawn(DSH_BIN, args, options);
}

function runDshTask({ task, workspaceDir, sessionId, jsonEvents }) {
  return new Promise((resolve) => {
    if (typeof task !== "string" || !task.trim()) {
      resolve({
        isError: true,
        content: [{ type: "text", text: "Error: 'task' must be a non-empty string." }],
      });
      return;
    }

    if (typeof workspaceDir !== "string" || !workspaceDir.trim()) {
      resolve({
        isError: true,
        content: [{ type: "text", text: "Error: 'workspaceDir' must be a non-empty path." }],
      });
      return;
    }

    try {
      const stat = fs.statSync(workspaceDir);
      if (!stat.isDirectory()) {
        resolve({
          isError: true,
          content: [{ type: "text", text: `Error: '${workspaceDir}' is not a directory.` }],
        });
        return;
      }
    } catch (err) {
      resolve({
        isError: true,
        content: [{ type: "text", text: `Error accessing workspaceDir '${workspaceDir}': ${err.message}` }],
      });
      return;
    }

    try {
      fs.mkdirSync(DSH_HOME, { recursive: true });
    } catch (err) {
      resolve({
        isError: true,
        content: [{ type: "text", text: `Error creating DSH_HOME '${DSH_HOME}': ${err.message}` }],
      });
      return;
    }

    const args = ["headless", "--patch", PATCH_PATH];
    if (jsonEvents) {
      args.push("--json");
    }
    if (typeof sessionId === "string" && sessionId.trim()) {
      args.push("--session-id", sessionId.trim());
    }
    // Pass "-" so dsh reads the prompt safely from stdin, avoiding shell quoting issues.
    args.push("-");

    const env = { ...process.env, DSH_HOME };
    // Prefer $DSH_HOME/.env when configured so a stale parent env key does not override it.
    if (hasDotEnvApiKey(DSH_HOME)) {
      delete env.DEEPSEEK_API_KEY;
    }

    const child = spawnDsh(args, workspaceDir, env);

    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolve({
        isError: true,
        content: [
          {
            type: "text",
            text: `DSH task timed out after ${TIMEOUT_MS / 1000}s.\n\nSTDOUT:\n${stdout}\n\nSTDERR:\n${stderr}`.trim(),
          },
        ],
      });
    }, TIMEOUT_MS);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        isError: true,
        content: [{ type: "text", text: `Failed to spawn '${DSH_BIN}': ${err.message}` }],
      });
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      const parts = [];
      if (stdout.trim()) parts.push(stdout.trim());
      if (stderr.trim()) parts.push(`[stderr]\n${stderr.trim()}`);
      const output = parts.join("\n\n") || `(exit code ${code}, no output)`;

      resolve({
        isError: code !== 0,
        content: [
          {
            type: "text",
            text: code === 0 ? output : `DSH exited with code ${code}\n\n${output}`,
          },
        ],
      });
    });

    child.stdin.write(task, "utf8");
    child.stdin.end();
  });
}

const TOOLS = [
  {
    name: "run_dsh_task",
    description:
      "Delegate a coding or implementation task to DeepSeek Harness (dsh headless / deepseek-flash) inside a specified workspace directory, using isolated DSH_HOME and the headless-safe approval patch.",
    inputSchema: {
      type: "object",
      properties: {
        task: {
          type: "string",
          description:
            "Task prompt or instruction for DSH (for example, instructing it to read and implement docs/dsh-plan/step-01.md).",
        },
        workspaceDir: {
          type: "string",
          description: "Absolute path to the target project workspace directory.",
        },
        sessionId: {
          type: "string",
          description: "Optional DSH session ID to resume a previous headless session.",
        },
        jsonEvents: {
          type: "boolean",
          description: "Optional. Pass --json to dsh headless to return structured JSON events.",
        },
      },
      required: ["task", "workspaceDir"],
    },
  },
];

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
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === "initialize") {
      sendResult(id, {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "dsh-mcp-server", version: "1.0.0" },
      });
    } else if (method === "ping") {
      sendResult(id, {});
    } else if (method === "tools/list") {
      sendResult(id, { tools: TOOLS });
    } else if (method === "tools/call") {
      const toolName = params?.name;
      if (toolName !== "run_dsh_task") {
        sendError(id, -32601, `Unknown tool: ${toolName}`);
        return;
      }
      const result = await runDshTask(params?.arguments ?? {});
      sendResult(id, result);
    } else {
      sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    sendError(id, -32603, err?.message || "Internal error");
  }
});
