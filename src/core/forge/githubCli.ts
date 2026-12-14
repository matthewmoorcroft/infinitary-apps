import { execFile } from "node:child_process";
import { settingFrom } from "@shared/envSettings";
import { GITHUB_LOGIN } from "@shared/githubLogin";
import { hostEnv } from "../hostEnv";
import { keptProgramLookup } from "../userBin";

/**
 * GitHub CLI's own sign-in, for a person whose organization blocks
 * third-party OAuth apps such as the app's own (`docs/forge.md`, "GitHub
 * CLI's sign-in"). GitHub lists GitHub CLI among the GitHub-owned apps a
 * person may authorize even where an organization owner restricted OAuth
 * app access, so its sign-in reaches what the app's cannot.
 *
 * The app never keeps GitHub CLI's token: it asks the program the person
 * installed (`gh auth token --hostname <host>`) each time a sign-in is
 * needed, and GitHub CLI refreshes an expiring token of its own first. The
 * app never runs GitHub CLI's sign-in, never installs it and never signs
 * it out.
 */

export const GITHUB_CLI_NAME = "gh";

/** GitHub CLI answers from its config or the Keychain at once; a hung one is given this long. */
export const GITHUB_CLI_TIMEOUT_MS = 10_000;

/** GitHub CLI's answer is reused this long, so a burst of requests asks it once. */
export const GITHUB_CLI_KEPT_MS = 60_000;

/**
 * What GitHub CLI answered for a host: its token; that it holds no sign-in
 * for the host (`none`); that the program is gone (`missing`); or that it
 * could not be asked (`failed`). The reason never carries the token.
 */
export type GitHubCliToken =
  | { token: string }
  | { problem: "none" | "missing" | "failed"; reason: string };

/** A login GitHub CLI takes after `--user`; anything else is never passed to a program. */
export function isGitHubLogin(value: unknown): value is string {
  return typeof value === "string" && GITHUB_LOGIN.test(value);
}

/** How the sign-in service reaches GitHub CLI; tests hand in a scripted one. */
export type GitHubCli = {
  find: () => string | undefined;
  /** The token of one signed-in account (`login`), or of the active account without it. */
  token: (program: string, host: string, login?: string) => Promise<GitHubCliToken>;
  /**
   * The logins GitHub CLI holds a sign-in for on a host, the active one
   * first; undefined where it could not say (a GitHub CLI too old to list
   * its accounts, or one that did not answer).
   */
  accounts?: (program: string, host: string) => Promise<string[] | undefined>;
  /** Hears `find`'s answer change without a call to it, as when GitHub CLI is installed while the app runs. */
  onFound?: (listener: () => void) => void;
};

/** A path the git helper can read back from the one-line sign-in file with a line tool. */
export function isGitHubCliPath(path: string): boolean {
  return path.startsWith("/") && !/["\\\n\r]/.test(path);
}

/** A token GitHub CLI prints: one line of letters, digits and underscores, as GitHub issues them. */
const TOKEN = /^[A-Za-z0-9_]{1,1024}$/;

export function readGitHubCliToken(
  program: string,
  host: string,
  env: NodeJS.ProcessEnv = hostEnv(),
  login?: string,
): Promise<GitHubCliToken> {
  if (login !== undefined && !isGitHubLogin(login)) {
    // i18n-exempt: a reason kept in the developer-only health log, as the others here are
    return Promise.resolve({ problem: "none", reason: `${login} is not a GitHub login` });
  }
  return new Promise((resolve) => {
    execFile(
      program,
      ["auth", "token", "--hostname", host, ...(login ? ["--user", login] : [])],
      { timeout: GITHUB_CLI_TIMEOUT_MS, env, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ENOENT" || code === "EACCES") {
            resolve({ problem: "missing", reason: `GitHub CLI was not found at ${program}` });
          } else if ((error as { killed?: boolean }).killed) {
            resolve({ problem: "failed", reason: "GitHub CLI did not answer in time" });
          } else if (/no oauth token|not logged in/i.test(String(stderr))) {
            resolve({
              problem: "none",
              reason: login
                ? `GitHub CLI holds no sign-in for ${login} on ${host}`
                : `GitHub CLI holds no sign-in for ${host}`,
            });
          } else {
            resolve({ problem: "failed", reason: `GitHub CLI exited with ${String(code)}` });
          }
          return;
        }
        const token = String(stdout).trim();
        resolve(
          TOKEN.test(token)
            ? { token }
            : { problem: "none", reason: `GitHub CLI holds no sign-in for ${host}` },
        );
      },
    );
  });
}

/**
 * The accounts GitHub CLI holds for a host (`gh auth status --json hosts`,
 * GitHub CLI 2.78 or newer), the active one first. Only a login that is
 * well formed and signed in without error is listed, and a program that
 * cannot answer, or answers in another shape, lists nothing (undefined).
 */
export function readGitHubCliAccounts(
  program: string,
  host: string,
  env: NodeJS.ProcessEnv = hostEnv(),
): Promise<string[] | undefined> {
  return new Promise((resolve) => {
    execFile(
      program,
      ["auth", "status", "--hostname", host, "--json", "hosts"],
      { timeout: GITHUB_CLI_TIMEOUT_MS, env, windowsHide: true, maxBuffer: 256 * 1024 },
      (_error, stdout) => {
        // `gh auth status` exits non-zero when any account is broken, yet still lists them all.
        try {
          const parsed = JSON.parse(String(stdout)) as {
            hosts?: Record<string, { login?: unknown; active?: unknown }[]>;
          };
          const entries = parsed.hosts?.[host];
          if (!Array.isArray(entries)) return resolve(undefined);
          const logins = entries
            .filter((entry) => isGitHubLogin(entry.login))
            .sort((a, b) => Number(b.active === true) - Number(a.active === true))
            .map((entry) => entry.login as string);
          resolve(logins);
        } catch {
          resolve(undefined);
        }
      },
    );
  });
}

/**
 * The person's own GitHub CLI, found on the search path the app captured.
 * `INFINITARY_GITHUB_CLI` stands in for it in dev and e2e only, gated like
 * the GitHub endpoint overrides: a program's path, or `none` for no GitHub
 * CLI at all, so no test finds the one installed on the computer it runs on.
 */
export function githubCliFor(options: { packaged: boolean; env?: NodeJS.ProcessEnv }): GitHubCli {
  const override = options.packaged
    ? undefined
    : settingFrom(options.env ?? process.env, "GITHUB_CLI")?.trim();
  const listeners = new Set<() => void>();
  const lookup = keptProgramLookup(GITHUB_CLI_NAME, {
    changed: () => {
      for (const listener of listeners) listener();
    },
  });
  return {
    find: () => {
      const found =
        override !== undefined
          ? override === "none" || override === ""
            ? undefined
            : override
          : lookup(hostEnv());
      return found && isGitHubCliPath(found) ? found : undefined;
    },
    token: (program, host, login) => readGitHubCliToken(program, host, undefined, login),
    accounts: (program, host) => readGitHubCliAccounts(program, host),
    onFound: (listener) => listeners.add(listener),
  };
}
