import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * Minimal, explicit environment for git.
 *  - VS Code's GIT_ASKPASS and similar variables never reach git
 *  - secrets like JWT_SECRET and DATABASE_URL never reach the child process
 */
function gitEnv() {
  const keep = ["PATH", "HOME", "USER", "LANG", "TMPDIR", "SYSTEMROOT"];
  const env = {};
  for (const k of keep) if (process.env[k]) env[k] = process.env[k];
  env.GIT_TERMINAL_PROMPT = "0"; // fail fast on private repos instead of hanging for a password
  return env;
}

/** Turns git's raw stderr into a message a person can act on. */
function friendlyCloneError(err) {
  if (err.killed) {
    return "The clone took longer than 5 minutes, so it was stopped. The repository is probably very large. Try uploading it as a ZIP instead.";
  }
  if (err.code === "ENOENT") {
    return "Git is not installed on the server running Orynt.";
  }

  const raw = String(err.stderr || err.message);

  // GitHub answers "private" and "does not exist" the same way, so we cover both
  if (/could not read Username|Authentication failed|repository .* not found|terminal prompts disabled/i.test(raw)) {
    return "This repository is private or doesn't exist. Orynt can only import public repositories for now. Check the URL, or upload the project as a ZIP.";
  }
  if (/Remote branch .* not found/i.test(raw)) {
    return "That branch doesn't exist in this repository. Check the branch name, or leave it empty to use the default branch.";
  }
  if (/Could not resolve host|unable to access|Failed to connect/i.test(raw)) {
    return "Couldn't reach GitHub. Check the server's internet connection and try again.";
  }

  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
  const reason = lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines[lines.length - 1] ?? "unknown error";
  return `Could not clone repository: ${reason}`;
}

/** Shallow-clones a public GitHub repo and returns the HEAD commit SHA. */
export async function cloneGithub(url, branch, dest) {
  const args = ["clone", "--depth", "100", "--single-branch"];
  if (branch) args.push("--branch", branch);
  args.push("--", url, dest); // "--" stops anything after it being read as an option

    try {
    await run("git", args, { env: gitEnv(), timeout: 300_000, maxBuffer: 10 * 1024 * 1024 });
  } catch (err) {
    throw new Error(friendlyCloneError(err));
  }

  const { stdout } = await run("git", ["-C", dest, "rev-parse", "HEAD"], { env: gitEnv() });
  return stdout.trim();
}