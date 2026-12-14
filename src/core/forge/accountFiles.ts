import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CommitIdentity, commitIdentitySchema } from "@shared/forges";
import { isGitHubLogin } from "./githubCli";

/**
 * The files a host's folder keeps for each GitHub CLI account and each
 * project that names one (docs/forge.md, "An account for each project").
 * `ForgeSignInStore` is their only caller, so each file keeps one writer.
 */

/** A host's folder of per-account files, one folder per GitHub CLI login. */
export const ACCOUNTS_DIR = "accounts";
/** The project-to-login lines the git helper reads (`writeProjectLoginLines`). */
export const PROJECT_LOGINS_FILE = "project-logins";

const PROJECT_PATH = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function identityFile(dir: string, login: string): string {
  return join(dir, ACCOUNTS_DIR, login, "commit-identity.json");
}

export function readAccountIdentity(
  dir: string,
  host: string,
  login: string,
): CommitIdentity | null {
  if (!isGitHubLogin(login)) return null;
  try {
    const saved = JSON.parse(readFileSync(identityFile(dir, login), "utf8"));
    return commitIdentitySchema.parse(saved.identity);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`Cannot read the commit identity for ${login} on ${host}.`);
  }
}

export function accountIdentityRevisionOf(dir: string, host: string, login: string): string {
  let kept = "";
  try {
    kept = readFileSync(identityFile(dir, login), "utf8");
  } catch {
    kept = "";
  }
  return createHash("sha256")
    .update(JSON.stringify([host, login, kept]))
    .digest("hex");
}

export function writeAccountIdentity(
  dir: string,
  host: string,
  login: string,
  identity: CommitIdentity | null,
  expected: string,
): void {
  if (!isGitHubLogin(login)) throw new Error(`${login} is not a GitHub login.`);
  if (accountIdentityRevisionOf(dir, host, login) !== expected)
    throw new Error(`The connection to ${host} changed. Open its current settings before saving.`);
  const file = identityFile(dir, login);
  if (identity === null) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify({ identity: commitIdentitySchema.parse(identity) }), {
    mode: 0o600,
  });
  renameSync(temp, file);
}

/**
 * Which login each project on a host names, one line per project:
 * `owner/repo login`, lower case, in a file the git helper reads with a
 * line tool when git asks who is pushing (`resources/git-askpass`). The
 * file is rewritten whole, so a project that left or changed is gone.
 */
export function writeProjectLoginLines(
  root: string,
  dir: string,
  entries: readonly { path: string; login: string }[],
): void {
  const file = join(dir, PROJECT_LOGINS_FILE);
  const lines = [
    ...new Set(
      entries
        .filter((entry) => isGitHubLogin(entry.login) && PROJECT_PATH.test(entry.path))
        .map((entry) => `${entry.path.toLowerCase()} ${entry.login}`),
    ),
  ].sort();
  if (lines.length === 0) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(root, { recursive: true, mode: 0o700 });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const text = `${lines.join("\n")}\n`;
  try {
    if (readFileSync(file, "utf8") === text) return;
  } catch {
    // Not written yet.
  }
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, text, { mode: 0o600 });
  renameSync(temp, file);
}

/** One project's line added, replaced or, with no login, dropped among the others already kept. */
export function keepProjectLoginLine(
  root: string,
  dir: string,
  path: string,
  login: string | undefined,
): void {
  if ((login !== undefined && !isGitHubLogin(login)) || !PROJECT_PATH.test(path)) return;
  let lines: string[] = [];
  try {
    lines = readFileSync(join(dir, PROJECT_LOGINS_FILE), "utf8").split("\n");
  } catch {
    // No file yet.
  }
  const wanted = path.toLowerCase();
  writeProjectLoginLines(root, dir, [
    ...lines.flatMap((line) => {
      const [key, kept] = line.split(" ");
      return key && kept && key !== wanted ? [{ path: key, login: kept }] : [];
    }),
    ...(login ? [{ path, login }] : []),
  ]);
}

/** The login a project names, as the file the git helper reads says; none without a line. */
export function projectLoginIn(dir: string, path: string): string | undefined {
  try {
    const wanted = path.toLowerCase();
    for (const line of readFileSync(join(dir, PROJECT_LOGINS_FILE), "utf8").split("\n")) {
      const [key, login] = line.split(" ");
      if (key === wanted && login) return login;
    }
  } catch {
    // No file: no project names a login.
  }
  return undefined;
}
