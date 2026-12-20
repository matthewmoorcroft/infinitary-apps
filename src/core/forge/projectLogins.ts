import { isForgeHostName } from "@shared/forges";
import type { ForgeSignInStore } from "./signInStore";

/** A project's account chosen before its clone is kept this long, past any clone's own limit. */
const PENDING_LOGIN_MS = 2 * 60 * 60_000;

export type ProjectLogin = { host: string; path: string; login: string };

/**
 * Which GitHub CLI account each project names, written to each GitHub CLI
 * host's folder for the git endpoint to read (`ForgeSignIns.gitSignIn`).
 * `ForgeSignIns` owns one and is its only caller (docs/forge.md, "An account
 * for each project").
 */
export class ProjectLogins {
  private pending = new Map<string, { login: string; at: number }>();
  private naming: readonly ProjectLogin[] = [];
  /**
   * Whether a list of projects was ever given: only the home has one. A
   * computer that runs work keeps its lines one at a time
   * (`ForgeSignInStore.keepProjectLogin`), and writing them whole from no
   * list would erase them.
   */
  private knowsProjects = false;

  constructor(
    private readonly store: ForgeSignInStore,
    private readonly now: () => number,
    private readonly log: (message: string) => void,
  ) {}

  /**
   * Which login each project names. Hosts signed in through GitHub CLI keep
   * their lines; every other host keeps none, since only GitHub CLI can act
   * as another account.
   */
  sync(projects: readonly ProjectLogin[]): void {
    this.naming = projects;
    this.knowsProjects = true;
    for (const key of this.pending.keys()) {
      const [host = "", path = ""] = key.split("\n");
      if (projects.some((project) => project.host === host && project.path.toLowerCase() === path))
        this.pending.delete(key);
    }
    this.write();
  }

  /**
   * A project not yet registered whose first clone must run as `login`:
   * kept until the registry lists the project (or two hours pass, longer than
   * any clone), so a change elsewhere in between cannot drop it.
   */
  note(host: string, path: string, login: string): void {
    this.pending.set(`${host}\n${path.toLowerCase()}`, { login, at: this.now() });
    this.write();
  }

  write(): void {
    if (!this.knowsProjects) return;
    for (const [key, pending] of this.pending) {
      if (this.now() - pending.at > PENDING_LOGIN_MS) this.pending.delete(key);
    }
    const pending = [...this.pending].map(([key, { login }]) => {
      const [host = "", path = ""] = key.split("\n");
      return { host, path, login };
    });
    const projects = [...this.naming, ...pending];
    const hosts = new Set([...projects.map((project) => project.host), ...this.store.hosts()]);
    for (const host of hosts) {
      if (!isForgeHostName(host)) continue;
      const record = this.store.read(host);
      // A host with no sign-in has no folder to fill; its file went with the folder.
      if (record === undefined || record === "unreadable") continue;
      try {
        this.store.writeProjectLogins(
          host,
          record.way === "cli" ? projects.filter((project) => project.host === host) : [],
        );
      } catch (caught) {
        // i18n-exempt: a line of the developer-only health log
        this.log(
          `could not write the project accounts for ${host}: ${caught instanceof Error ? caught.message : String(caught)}`,
        );
      }
    }
  }
}
