import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "./db";
import { SettingsStore } from "./settingsStore";

// The search service through a custom connection is saved beside the keyed
// services under `web-search-services` as two references, the connection's
// account and the model, and never a key (docs/web-search.md, "A service
// through your connection").

function setup() {
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const saved = () => {
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get("web-search-services") as
      | { value: string }
      | undefined;
    return row ? (JSON.parse(row.value) as { services: unknown[] }).services : undefined;
  };
  const write = (services: unknown[]) =>
    db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
      .run("web-search-services", JSON.stringify({ services }));
  return { settings, saved, write };
}

describe("the service through a connection, as saved", () => {
  it("keeps only the connection's account and model, after the services before it", () => {
    const { settings, saved } = setup();
    settings.addWebSearchService("brave", "ref-brave");
    settings.addWebSearchConnection("acct-1", "search-model");
    expect(saved()).toEqual([
      { service: "brave", ref: "ref-brave" },
      { service: "connection", account: "acct-1", model: "search-model" },
    ]);
    expect(settings.getWebSearchConnection()).toEqual({ account: "acct-1", model: "search-model" });
    expect(settings.getWebSearch()).toEqual({ added: ["brave", "connection"] });
    // It names no key, so only the keyed service's reference is a key's.
    expect(settings.getWebSearchKeys()).toEqual([{ service: "brave", ref: "ref-brave" }]);
    expect(settings.readWebSearchKeys()).toEqual([{ service: "brave", ref: "ref-brave" }]);
  });

  it("added again, keeps its place and switch and takes the new connection and model", () => {
    const { settings, saved } = setup();
    settings.addWebSearchConnection("acct-1", "search-model");
    settings.addWebSearchService("exa-key", "ref-exa");
    settings.setWebSearchRow("connection", false);
    settings.addWebSearchConnection("acct-2", "other-model");
    expect(saved()).toEqual([
      { service: "connection", account: "acct-2", model: "other-model", allowed: false },
      { service: "exa-key", ref: "ref-exa" },
    ]);
    expect(settings.getWebSearch()).toEqual({
      connection: false,
      added: ["connection", "exa-key"],
    });
  });

  it("is removed with its switch, forgetting no key", () => {
    const { settings, saved } = setup();
    settings.addWebSearchConnection("acct-1", "search-model");
    settings.setWebSearchRow("connection", false);
    expect(settings.removeWebSearchService("connection")).toBeUndefined();
    expect(saved()).toEqual([]);
    expect(settings.getWebSearchConnection()).toBeUndefined();
    expect(settings.getWebSearch()).toEqual({});
  });

  it("reads an entry missing its model as unreadable, so Secrets forgets no key while it stands", () => {
    const { settings, write } = setup();
    write([
      { service: "brave", ref: "ref-brave" },
      { service: "connection", account: "acct-1" },
    ]);
    expect(settings.getWebSearchConnection()).toBeUndefined();
    expect(settings.getWebSearch()).toEqual({ added: ["brave"] });
    expect(settings.readWebSearchKeys()).toBeUndefined();
  });
});
