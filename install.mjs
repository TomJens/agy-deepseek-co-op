import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseArgs(argv) {
  const opts = {
    dshBin: "dsh",
    dshHome: "",
    model: "",
    backend: "",
    lmstudioUrl: "",
    lmstudioModel: "",
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dsh-bin" && argv[i + 1]) {
      opts.dshBin = argv[++i];
    } else if (argv[i] === "--dsh-home" && argv[i + 1]) {
      opts.dshHome = argv[++i];
    } else if (argv[i] === "--model" && argv[i + 1]) {
      opts.model = argv[++i];
    } else if (argv[i] === "--backend" && argv[i + 1]) {
      opts.backend = argv[++i];
    } else if (argv[i] === "--lmstudio-url" && argv[i + 1]) {
      opts.lmstudioUrl = argv[++i];
    } else if (argv[i] === "--lmstudio-model" && argv[i + 1]) {
      opts.lmstudioModel = argv[++i];
    }
  }
  return opts;
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === ".github" || entry.name === "node_modules" || entry.name === "test" || entry.name === "GEMINI.md") continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

const { dshBin, dshHome, model, backend, lmstudioUrl, lmstudioModel } = parseArgs(process.argv.slice(2));
const targetPluginDir = path.join(os.homedir(), ".gemini", "config", "plugins", "deepseek-co-op");

if (path.resolve(__dirname) !== path.resolve(targetPluginDir)) {
  copyDir(__dirname, targetPluginDir);
}

const env = { DSH_BIN: dshBin };
if (dshHome) env.DSH_HOME = dshHome;
if (model) env.DSH_MODEL = model;
if (backend) env.DSH_DEFAULT_BACKEND = backend;
if (lmstudioUrl) env.LMSTUDIO_BASE_URL = lmstudioUrl;
if (lmstudioModel) env.LMSTUDIO_MODEL = lmstudioModel;

const mcpConfig = {
  mcpServers: {
    dsh: {
      command: process.execPath,
      args: [
        "${PLUGIN_ROOT}/skills/dsh-delegate/scripts/dsh-mcp-server.mjs",
        "--data-dir=${PLUGIN_DATA}",
      ],
      env,
    },
  },
};

fs.writeFileSync(
  path.join(targetPluginDir, "mcp_config.json"),
  JSON.stringify(mcpConfig, null, 2) + "\n",
  "utf8"
);

console.log(`Installed deepseek-co-op v0.3.5 to: ${targetPluginDir}`);
console.log(`Configured MCP server using node: ${process.execPath}`);
console.log(
  `DSH_BIN=${dshBin}${dshHome ? `, DSH_HOME=${dshHome}` : " (DSH_HOME defaults to ~/.dsh-headless)"}${model ? `, DSH_MODEL=${model}` : ""}${backend ? `, DSH_DEFAULT_BACKEND=${backend}` : ""}${lmstudioUrl ? `, LMSTUDIO_BASE_URL=${lmstudioUrl}` : ""}${lmstudioModel ? `, LMSTUDIO_MODEL=${lmstudioModel}` : ""}`
);
