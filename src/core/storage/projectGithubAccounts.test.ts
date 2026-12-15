import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  ALL_VERSIONS,
  appliedVersions,
  columnNames,
  tmpUserData,
} from "../../../tests/helpers/migrations";
import { RepoRegistry } from "../workspace/repoRegistry";
import { openDatabase } from "./db";
import { RETIREMENT_COPY, retireForkAccountMigration } from "./projectGithubAccounts";

// The fork keeps each project's GitHub account with no numbered migration of
// its own, so every upstream migration runs on the fork's data at the number
// upstream gave it (docs/saved-data-compatibility.md, "A project's GitHub account").

/** The numbered migrations of the release the fork's account change was first built on. */
const FORK_BASE = 174;

function addProject(db: Database.Database, id: string, name: string): void {
  db.prepare(
    "INSERT INTO repos (id, path, name, added_at, setup_kind, kind, delivery) VALUES (?, ?, ?, 1, 'clone', 'project', 'direct-pr')",
  ).run(id, `/fleet/${name}`, name);
}

/** A profile as the earlier fork build left it: the release's migrations, then its own 175. */
function earlierForkProfile(logins: Record<string, string | null>): string {
  const dir = tmpUserData();
  const db = openDatabase(dir, FORK_BASE);
  for (const id of Object.keys(logins)) addProject(db, id, `project-${id}`);
  // What the earlier build's migration 175 ran: addColumn, then the migrator's record.
  db.exec("ALTER TABLE repos ADD COLUMN github_login TEXT");
  db.prepare("INSERT INTO schema_migrations (version) VALUES (175)").run();
  for (const [id, login] of Object.entries(logins))
    db.prepare("UPDATE repos SET github_login = ? WHERE id = ?").run(login, id);
  db.close();
  return dir;
}

describe("a project's GitHub account kept outside the numbered migrations", () => {
  it("on fresh data, keeps an account per project with no repos column, and the start leaves it alone", () => {
    const dir = tmpUserData();
    expect(retireForkAccountMigration(dir)).toBe(false);
    const db = openDatabase(dir);
    expect(appliedVersions(db)).toEqual(ALL_VERSIONS);
    expect(columnNames(db, "repos")).not.toContain("github_login");
    addProject(db, "r-fresh", "harbor");
    const registry = new RepoRegistry(db, join(dir, "fleet"));
    expect(registry.configure("r-fresh", { githubLogin: "ada-lovelace" }).githubLogin).toBe(
      "ada-lovelace",
    );
    db.close();
    expect(retireForkAccountMigration(dir)).toBe(false);
    expect(existsSync(join(dir, RETIREMENT_COPY))).toBe(false);
  });

  it("on data that recorded the earlier fork's 175, copies it, takes the 175 back and keeps each account", () => {
    const dir = earlierForkProfile({ "r-named": "ada-lovelace", "r-unset": null });
    expect(retireForkAccountMigration(dir)).toBe(true);

    const copy = new Database(join(dir, RETIREMENT_COPY), { readonly: true });
    expect(appliedVersions(copy)).toContain(175);
    expect(columnNames(copy, "repos")).toContain("github_login");
    copy.close();

    const pristine = openDatabase(tmpUserData(), FORK_BASE);
    const releaseColumns = columnNames(pristine, "repos");
    pristine.close();
    const retired = new Database(join(dir, "firstmate.db"), { readonly: true });
    expect(appliedVersions(retired)).toEqual(ALL_VERSIONS.slice(0, FORK_BASE));
    expect(columnNames(retired, "repos")).toEqual(releaseColumns);
    retired.close();

    // The saved-data check accepts it, and every migration after the release
    // runs at its own number, upstream's 175 included.
    const db = openDatabase(dir);
    expect(appliedVersions(db)).toEqual(ALL_VERSIONS);
    const registry = new RepoRegistry(db, join(dir, "fleet"));
    expect(registry.get("r-named")?.githubLogin).toBe("ada-lovelace");
    expect(registry.get("r-unset")?.githubLogin).toBeUndefined();
    db.close();
    expect(retireForkAccountMigration(dir)).toBe(false);
  });

  it("on data after upstream's own 175 and 176, changes nothing", () => {
    const dir = tmpUserData();
    const db = openDatabase(dir, FORK_BASE);
    addProject(db, "r-upstream", "harbor");
    // Two later upstream migrations, each recorded by the migrator.
    db.exec("ALTER TABLE tasks ADD COLUMN short_title TEXT");
    db.exec("ALTER TABLE plugins ADD COLUMN registry TEXT");
    db.prepare("INSERT INTO schema_migrations (version) VALUES (175), (176)").run();
    db.close();
    const before = readFileSync(join(dir, "firstmate.db"));

    expect(retireForkAccountMigration(dir)).toBe(false);
    expect(readFileSync(join(dir, "firstmate.db")).equals(before)).toBe(true);
    expect(existsSync(join(dir, RETIREMENT_COPY))).toBe(false);

    const reopened = new Database(join(dir, "firstmate.db"), { readonly: true });
    expect(appliedVersions(reopened)).toEqual([...ALL_VERSIONS.slice(0, FORK_BASE), 175, 176]);
    expect(columnNames(reopened, "tasks")).toContain("short_title");
    reopened.close();
  });

  it("on data where a later release added repos.github_login and records past 175, changes nothing", () => {
    const dir = tmpUserData();
    const db = openDatabase(dir, FORK_BASE);
    addProject(db, "r-later", "harbor");
    db.exec("ALTER TABLE repos ADD COLUMN github_login TEXT");
    db.prepare("UPDATE repos SET github_login = 'grace-hopper' WHERE id = 'r-later'").run();
    db.prepare("INSERT INTO schema_migrations (version) VALUES (175), (176)").run();
    db.close();
    const before = readFileSync(join(dir, "firstmate.db"));

    expect(retireForkAccountMigration(dir)).toBe(false);
    expect(readFileSync(join(dir, "firstmate.db")).equals(before)).toBe(true);
    expect(existsSync(join(dir, RETIREMENT_COPY))).toBe(false);
  });
});
