import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openInMemoryDatabase } from "../storage/db";
import { RepoRegistry } from "./repoRegistry";

vi.setConfig({ testTimeout: 10_000 });

// A project's GitHub account (docs/forge.md, "An account for each project"): the setting
// is saved and cleared like any other, and whatever listens for projects hears each change.
describe("a project's GitHub account", () => {
  let db: ReturnType<typeof openInMemoryDatabase>;
  afterEach(() => {
    db?.close();
    vi.unstubAllEnvs();
  });

  it("saves the login a project names, clears it, and tells the listeners each time", async () => {
    vi.stubEnv("HOME", scratchDir("github-login-home-"));
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    db = openInMemoryDatabase();
    const registry = new RepoRegistry(db, scratchDir("github-login-fleet-"));
    const { repo } = await registry.setup({ kind: "init", name: "slidewright" });
    const heard: (string | undefined)[] = [];
    registry.onChanged(() => heard.push(registry.get(repo.id)?.githubLogin));
    expect(repo.githubLogin).toBeUndefined();
    registry.configure(repo.id, { githubLogin: "matthew-moorcroft_data" });
    expect(registry.get(repo.id)?.githubLogin).toBe("matthew-moorcroft_data");
    registry.configure(repo.id, { githubLogin: null });
    expect(registry.get(repo.id)?.githubLogin).toBeUndefined();
    expect(heard).toEqual(["matthew-moorcroft_data", undefined]);
  });
});
