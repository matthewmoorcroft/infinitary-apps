import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { readGitHubCliAccounts } from "./githubCli";

// The shape `gh auth status --hostname github.com --json hosts` prints on a Mac signed in to a
// business account (active) and a personal one, as GitHub CLI 2.94 answers it.
const TWO_ACCOUNTS = JSON.stringify({
  hosts: {
    "github.com": [
      {
        state: "success",
        active: false,
        host: "github.com",
        login: "matthewmoorcroft",
        scopes: "gist, repo",
        gitProtocol: "https",
      },
      {
        state: "success",
        active: true,
        host: "github.com",
        login: "matthew-moorcroft_data",
        scopes: "repo",
        gitProtocol: "https",
      },
    ],
  },
});

function program(output: string, exitCode: number): string {
  const path = join(scratchDir("infinitary-gh-status-"), "gh");
  writeFileSync(path, `#!/bin/sh\ncat <<'JSON'\n${output}\nJSON\nexit ${exitCode}\n`);
  chmodSync(path, 0o755);
  return path;
}

describe("the accounts GitHub CLI holds", () => {
  const env = { PATH: process.env.PATH };

  it("lists the active account first, even when GitHub CLI exits non-zero for a broken one", async () => {
    expect(await readGitHubCliAccounts(program(TWO_ACCOUNTS, 1), "github.com", env)).toEqual([
      "matthew-moorcroft_data",
      "matthewmoorcroft",
    ]);
  });

  it("lists nothing for a host it holds no account for, and for output that is not its list", async () => {
    expect(
      await readGitHubCliAccounts(program(TWO_ACCOUNTS, 0), "github.corp.example", env),
    ).toBeUndefined();
    expect(await readGitHubCliAccounts(program("not json", 0), "github.com", env)).toBeUndefined();
  });

  it("drops a login that is not a GitHub login rather than pass it on to a shell", async () => {
    const odd = JSON.stringify({
      hosts: {
        "github.com": [
          { active: true, login: "a b; rm" },
          { active: false, login: "biz" },
        ],
      },
    });
    expect(await readGitHubCliAccounts(program(odd, 0), "github.com", env)).toEqual(["biz"]);
  });
});
