import { existsSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { type AppDatabase, readDatabaseSnapshot } from "./db";

/**
 * The GitHub CLI account each project uses (docs/saved-data-compatibility.md,
 * "A project's GitHub account"), kept in a table of its own that this file
 * creates when it is missing, never through a numbered migration.
 *
 * This change is carried only on a fork, which takes every upstream release
 * by merge. The migration ledger's numbers are list positions, and a saved
 * database records each number it ran, so a fork migration would take the
 * number of the next upstream one and that upstream migration would be
 * skipped on the fork's data for good. A table outside the ledger takes no
 * number; `RepoRegistry` is its only writer, a row goes with its project, and
 * dropping the table reverses it.
 */
export const PROJECT_GITHUB_ACCOUNTS = "project_github_accounts";

/** Creates the table on a database that lacks it; a connection that finds it writes nothing, so a read-only one opens too. */
export function ensureProjectGithubAccounts(db: AppDatabase): void {
  const present = db
    // i18n-exempt: SQL, never shown
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(PROJECT_GITHUB_ACCOUNTS);
  if (present) return;
  // i18n-exempt: SQL, never shown
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${PROJECT_GITHUB_ACCOUNTS} (repo_id TEXT PRIMARY KEY, login TEXT NOT NULL) WITHOUT ROWID`,
  );
}

/** Names the account a project uses, or clears it with null. */
export function writeProjectGithubAccount(
  db: AppDatabase,
  repoId: string,
  login: string | null,
): void {
  if (login === null) {
    // i18n-exempt: SQL, never shown
    db.prepare(`DELETE FROM ${PROJECT_GITHUB_ACCOUNTS} WHERE repo_id = ?`).run(repoId);
    return;
  }
  // i18n-exempt: SQL, never shown
  db.prepare(
    `INSERT INTO ${PROJECT_GITHUB_ACCOUNTS} (repo_id, login) VALUES (?, ?) ON CONFLICT(repo_id) DO UPDATE SET login = excluded.login`,
  ).run(repoId, login);
}

/**
 * The migration an earlier build of this fork ran: `repos.github_login`,
 * recorded as number 175. Upstream's own 175 is a different migration, so
 * the record must go before a build that knows upstream's 175 opens the data.
 */
export const RETIRED_FORK_MIGRATION = 175;
const RETIRED_COLUMN = "github_login";

/** Where the copy of the database taken before the retirement goes, beside it. */
export const RETIREMENT_COPY = "firstmate-before-project-account-move.db";

/**
 * Takes back what an earlier build of this fork's migration 175 did, once,
 * before the saved-data check reads the database's history: copies the whole
 * database beside itself, moves each project's saved account into
 * `project_github_accounts`, drops `repos.github_login` and deletes record
 * 175, so the next numbered migration this build or a later one knows runs
 * at 175 as upstream wrote it.
 *
 * That build added `repos.github_login` and knew no migration past 175, so
 * the column together with a history ending at 175 is the sign the record
 * is the fork's. Any other database is left untouched, including one where
 * a later upstream release adds a column of that name and records more than
 * 175. It runs where the start holds the app's single-instance lock, before
 * any service opens the database.
 */
export function retireForkAccountMigration(userDataDir: string): boolean {
  const path = join(userDataDir, "firstmate.db");
  if (!existsSync(path)) return false;
  // Read through a private copy first, as the saved-data check does, so a
  // database this leaves alone gains no sidecar files either.
  const retired = readDatabaseSnapshot(path, (db) => {
    const columns = db
      // i18n-exempt: SQL, never shown
      .prepare("SELECT name FROM pragma_table_info('repos')")
      .all() as { name: string }[];
    if (!columns.some((column) => column.name === RETIRED_COLUMN)) return false;
    const newest = db
      // i18n-exempt: SQL, never shown
      .prepare("SELECT max(version) AS version FROM schema_migrations")
      .get() as { version: number | null };
    return newest.version === RETIRED_FORK_MIGRATION;
  });
  if (!retired) return false;
  const db = new Database(path, { fileMustExist: true });
  try {
    // VACUUM INTO refuses to write over an existing file, so an earlier copy is never replaced.
    const copy = join(userDataDir, RETIREMENT_COPY);
    // i18n-exempt: SQL, never shown
    db.prepare("VACUUM INTO ?").run(
      existsSync(copy)
        ? join(userDataDir, `firstmate-before-project-account-move-${Date.now()}.db`)
        : copy,
    );
    db.transaction(() => {
      ensureProjectGithubAccounts(db);
      // i18n-exempt: SQL, never shown
      db.exec(
        `INSERT OR IGNORE INTO ${PROJECT_GITHUB_ACCOUNTS} (repo_id, login)
           SELECT id, ${RETIRED_COLUMN} FROM repos WHERE ${RETIRED_COLUMN} IS NOT NULL AND ${RETIRED_COLUMN} != ''`,
      );
      // i18n-exempt: SQL, never shown
      db.exec(`ALTER TABLE repos DROP COLUMN ${RETIRED_COLUMN}`);
      // i18n-exempt: SQL, never shown
      db.prepare("DELETE FROM schema_migrations WHERE version = ?").run(RETIRED_FORK_MIGRATION);
    })();
    return true;
  } finally {
    db.close();
  }
}
