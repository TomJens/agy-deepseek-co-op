import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Run a git command in `cwd` with a timeout.
 */
export function runGit(args, cwd, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;

    const child = spawn("git", args, {
      cwd,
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
      done({
        ok: false,
        code: 124,
        stdout,
        stderr: `${stderr}\nGit command timed out after ${Math.round(timeoutMs / 1000)}s`.trim(),
      });
    }, timeoutMs);

    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      done({
        ok: false,
        code: 1,
        stdout,
        stderr: err?.message || String(err),
      });
    });
    child.on("close", (code) => {
      done({
        ok: code === 0,
        code: code ?? 1,
        stdout,
        stderr,
      });
    });
  });
}

/**
 * Resolve the Git repository top-level root and relative workspace subdirectory.
 */
export async function resolveGitRepoRoot(workspaceDir) {
  const topRes = await runGit(["rev-parse", "--show-toplevel"], workspaceDir);
  if (!topRes.ok || !topRes.stdout.trim()) {
    return { ok: false, error: "Worktree isolation requires a Git repository." };
  }

  let repoRootReal;
  let workspaceReal;
  try {
    repoRootReal = fs.realpathSync(path.resolve(topRes.stdout.trim()));
    workspaceReal = fs.realpathSync(path.resolve(workspaceDir));
  } catch (err) {
    return { ok: false, error: `Failed to resolve Git repository path: ${err.message}` };
  }

  const headRes = await runGit(["rev-parse", "--verify", "HEAD"], repoRootReal);
  if (!headRes.ok) {
    return {
      ok: false,
      error: "Git repository has no commits yet. Create an initial commit before using worktree isolation.",
    };
  }

  let relSubdir = path.relative(repoRootReal, workspaceReal);
  if (!relSubdir || relSubdir === "." || relSubdir.startsWith("..") || path.isAbsolute(relSubdir)) {
    relSubdir = "";
  }

  return { ok: true, repoRoot: repoRootReal, relSubdir };
}

/**
 * Create an isolated Git worktree and branch for a delegated task.
 */
export async function createTaskWorktree({ workspaceDir, taskId, worktreeBaseDir, baseRef }) {
  const rootRes = await resolveGitRepoRoot(workspaceDir);
  if (!rootRes.ok) return rootRes;

  const { repoRoot, relSubdir } = rootRes;
  const ref = typeof baseRef === "string" && baseRef.trim() ? baseRef.trim() : "HEAD";
  const verifyRes = await runGit(["rev-parse", "--verify", ref], repoRoot);
  if (!verifyRes.ok || !verifyRes.stdout.trim()) {
    return {
      ok: false,
      error: `Invalid baseRef '${ref}': ${(verifyRes.stderr || verifyRes.stdout || "ref not found").trim()}`,
    };
  }
  const baseCommit = verifyRes.stdout.trim();

  const safeTaskId = String(taskId || "task")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_") || "task";
  const branch = `coop/${safeTaskId}`;
  const worktreePath = path.join(worktreeBaseDir, safeTaskId);

  try {
    fs.mkdirSync(worktreeBaseDir, { recursive: true });
  } catch (err) {
    return { ok: false, error: `Failed to prepare worktree directory: ${err.message}` };
  }

  const addRes = await runGit(["worktree", "add", "-b", branch, worktreePath, ref], repoRoot);
  if (!addRes.ok) {
    return {
      ok: false,
      error: `Failed to create worktree on branch '${branch}': ${(addRes.stderr || addRes.stdout || `exit ${addRes.code}`).trim()}`,
    };
  }

  let executionDir = relSubdir ? path.join(worktreePath, relSubdir) : worktreePath;
  if (!fs.existsSync(executionDir)) {
    executionDir = worktreePath;
  }

  return {
    ok: true,
    repoRoot,
    worktreePath,
    executionDir,
    branch,
    baseCommit,
  };
}

function parsePorcelainPath(line) {
  let raw = line.slice(3).trim();
  const renameIdx = raw.indexOf(" -> ");
  if (renameIdx !== -1) {
    raw = raw.slice(renameIdx + 4).trim();
  }
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    raw = raw.slice(1, -1);
  }
  return raw;
}

/**
 * Summarize tracked, committed, and untracked changes inside a task worktree.
 */
export async function collectWorktreeSummary({ worktreePath, baseCommit }) {
  if (!worktreePath || !fs.existsSync(worktreePath)) {
    return { dirty: false, commitCount: 0, changedFiles: [], diffStat: "" };
  }

  const statusRes = await runGit(["-c", "core.quotePath=false", "status", "--porcelain"], worktreePath);
  const statusLines = statusRes.ok
    ? statusRes.stdout.split(/\r?\n/).filter((line) => line.trim().length > 0)
    : [];

  const fileSet = new Set();
  const untrackedFiles = [];
  for (const line of statusLines) {
    const filePath = parsePorcelainPath(line);
    if (!filePath) continue;
    fileSet.add(filePath);
    if (line.startsWith("??")) {
      untrackedFiles.push(filePath);
    }
  }

  const diffNamesRes = await runGit(
    ["-c", "core.quotePath=false", "diff", "--name-only", baseCommit],
    worktreePath
  );
  if (diffNamesRes.ok) {
    for (const line of diffNamesRes.stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) fileSet.add(trimmed);
    }
  }

  const diffStatRes = await runGit(["diff", "--stat", baseCommit], worktreePath);
  let diffStat = diffStatRes.ok ? diffStatRes.stdout.trim() : "";
  if (!diffStat && untrackedFiles.length > 0) {
    diffStat = untrackedFiles.map((file) => ` ${file} | (untracked new file)`).join("\n");
  }

  const countRes = await runGit(["rev-list", "--count", `${baseCommit}..HEAD`], worktreePath);
  const parsedCount = countRes.ok ? Number.parseInt(countRes.stdout.trim(), 10) : 0;
  const commitCount = Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : 0;

  return {
    dirty: statusLines.length > 0,
    commitCount,
    changedFiles: Array.from(fileSet),
    diffStat,
  };
}

/**
 * Inspect detailed status and unified diff in a task worktree against baseCommit.
 */
export async function inspectTaskWorktree({ worktreePath, baseCommit, maxDiffChars = 16000 }) {
  const summary = await collectWorktreeSummary({ worktreePath, baseCommit });
  if (!worktreePath || !fs.existsSync(worktreePath)) {
    return {
      ok: false,
      ...summary,
      statusShort: "",
      diff: "",
      error: "Worktree directory no longer exists on disk.",
    };
  }

  const statusShortRes = await runGit(["-c", "core.quotePath=false", "status", "--short"], worktreePath);
  const statusShort = statusShortRes.ok ? statusShortRes.stdout.trim() : "";

  const diffRes = await runGit(["diff", baseCommit], worktreePath);
  let diff = diffRes.ok ? diffRes.stdout : "";
  if (diff.length > maxDiffChars) {
    const remaining = diff.length - maxDiffChars;
    diff = `${diff.slice(0, maxDiffChars)}\n\n... [diff truncated: ${remaining} more characters]`;
  }

  return {
    ok: true,
    ...summary,
    statusShort,
    diff,
  };
}

/**
 * Remove a temporary worktree directory, prune stale refs, and delete its branch.
 */
export async function cleanupWorktreeAndBranch({ repoRoot, worktreePath, branch }) {
  if (repoRoot && worktreePath) {
    await runGit(["worktree", "remove", "--force", worktreePath], repoRoot);
    if (fs.existsSync(worktreePath)) {
      try {
        fs.rmSync(worktreePath, { recursive: true, force: true });
      } catch {
        // ignore best-effort cleanup failure
      }
      await runGit(["worktree", "prune"], repoRoot);
    }
  }
  if (repoRoot && branch) {
    await runGit(["branch", "-D", branch], repoRoot);
  }
}

/**
 * Commit any dirty edits in the worktree, merge its branch into repoRoot, and clean up.
 */
export async function mergeTaskWorktree({ repoRoot, worktreePath, branch, baseCommit }) {
  const summary = await collectWorktreeSummary({ worktreePath, baseCommit });
  if (summary.changedFiles.length === 0 && summary.commitCount === 0) {
    await cleanupWorktreeAndBranch({ repoRoot, worktreePath, branch });
    return {
      ok: true,
      merged: false,
      cleanedUp: true,
      message: "No changes found in worktree; removed temporary worktree and branch.",
    };
  }

  if (summary.dirty) {
    const addRes = await runGit(["add", "-A"], worktreePath);
    if (!addRes.ok) {
      return {
        ok: false,
        error: `Failed to stage worktree changes: ${(addRes.stderr || addRes.stdout).trim()}`,
      };
    }
    const commitRes = await runGit(
      [
        "-c",
        "user.name=Deepseek Co-Op",
        "-c",
        "user.email=deepseek-co-op@local",
        "commit",
        "-m",
        `chore(coop): apply task ${branch}`,
      ],
      worktreePath
    );
    if (!commitRes.ok) {
      return {
        ok: false,
        error: `Failed to commit worktree changes: ${(commitRes.stderr || commitRes.stdout).trim()}`,
      };
    }
  }

  const mergeRes = await runGit(["merge", "--no-edit", branch], repoRoot);
  if (!mergeRes.ok) {
    await runGit(["merge", "--abort"], repoRoot);
    const details = (mergeRes.stderr || mergeRes.stdout).trim();
    return {
      ok: false,
      error: `Merge failed (working tree conflict or uncommitted edits in main repo). Worktree preserved at ${worktreePath} on branch ${branch}. Details: ${details}`,
    };
  }

  await cleanupWorktreeAndBranch({ repoRoot, worktreePath, branch });
  return {
    ok: true,
    merged: true,
    cleanedUp: true,
    branch,
    changedFiles: summary.changedFiles,
    message: `Merged branch ${branch} into main workspace and removed worktree.`,
  };
}

/**
 * Discard a task worktree and permanently delete its branch.
 */
export async function discardTaskWorktree({ repoRoot, worktreePath, branch }) {
  await cleanupWorktreeAndBranch({ repoRoot, worktreePath, branch });
  return {
    ok: true,
    discarded: true,
    cleanedUp: true,
    branch,
    message: `Discarded worktree and deleted branch ${branch}.`,
  };
}
