import { CONNECTION_SEARCH, type WebSearchChoice, webSearchChoiceSchema } from "@shared/webSearch";
import { describe, expect, it } from "vitest";
import { crewWebSearch } from "../orchestrator/crewWebSearch";
import { LOCAL_MACHINE_ID, type SessionBinding } from "../session/session";
import { choiceThere, HomeWebSearch, type RowSearchOutcome } from "./webSearchService";

// The search service through a custom connection (docs/web-search.md, "A
// service through your connection") is a row of the list like any added
// service, searched only on the first mate's computer.

const PAGES: RowSearchOutcome = {
  searched: true,
  sources: [{ title: "Synthetic page", url: "https://docs.example.org/page", excerpt: "" }],
};

function home(choice: WebSearchChoice, sent: string[]) {
  return new HomeWebSearch({
    choice: () => choice,
    connected: () => true,
    models: () => ({}),
    rows: {
      claude: async () => {
        sent.push("claude");
        return PAGES;
      },
      [CONNECTION_SEARCH]: async (caller) => {
        sent.push(`connection:${caller.taskId}`);
        return {
          ...PAGES,
          name: "Team gateway",
          accountId: "acct-connection",
          model: { provider: "fm-custom-0123456789abcdef", id: "search-model" },
          usage: { input: 10, output: 5 } as never,
        };
      },
      exa: async () => {
        sent.push("exa");
        return PAGES;
      },
    },
    recordUsage: (input) => sent.push(`booked:${input.accountId}:${input.model?.id}`),
  });
}

const claudeCrewmate = (machineId: string) =>
  ({
    taskId: "task-1",
    machineId,
    cwd: "/work",
    model: { provider: "anthropic-claude", id: "a-claude-model" },
  }) as never;
const claudeBinding = { backend: "claude", accountId: "acct-claude" } as SessionBinding;

describe("a Claude crewmate whose Claude row is off", () => {
  it("is served the app's web_search, whose search goes through the connection and names it", async () => {
    const sent: string[] = [];
    const service = home({ claude: false, added: [CONNECTION_SEARCH] }, sent);
    const served = crewWebSearch(
      { webSearch: service, machines: { listsChange: () => true } as never },
      "task-1",
      claudeCrewmate(LOCAL_MACHINE_ID),
      claudeBinding,
    );
    expect(served.search).toEqual({ tool: "web_search" });
    expect(served.providerSearch).toBe(false);
    const text = await served.onWebSearch?.({ query: "electron showInactive" });
    expect(sent).toEqual(["connection:task-1", "booked:acct-connection:search-model"]);
    expect(text).toMatch(/^web_search "electron showInactive" with Team gateway: 1 page\./);
  });

  it("keeps its own WebSearch while its row is on, the connection's row untouched", async () => {
    const sent: string[] = [];
    const served = crewWebSearch(
      {
        webSearch: home({ added: [CONNECTION_SEARCH] }, sent),
        machines: { listsChange: () => true } as never,
      },
      "task-1",
      claudeCrewmate(LOCAL_MACHINE_ID),
      claudeBinding,
    );
    expect(served.onWebSearch).toBeUndefined();
    expect(typeof served.providerSearch).toBe("function");
    expect(sent).toEqual([]);
  });

  it("goes on to the next row when the connection's row is off", async () => {
    const sent: string[] = [];
    const service = home({ claude: false, connection: false, added: [CONNECTION_SEARCH] }, sent);
    const answer = await service.search({ taskId: "task-1" }, "electron showInactive");
    expect(sent).toEqual(["exa"]);
    expect(answer.source).toBe("exa");
  });
});

describe("a computer that runs work", () => {
  it("is never answered the service through a connection, which searches only at the home", async () => {
    const sent: string[] = [];
    const choice: WebSearchChoice = {
      claude: false,
      connection: true,
      brave: false,
      added: ["brave", CONNECTION_SEARCH],
    };
    const service = home(choice, sent);
    const answered = await service.answer("device-2", "task-1");
    expect(answered.choice).toEqual({ claude: false, brave: false, added: ["brave"] });
    // An older computer reads the answer with the choice it knows; nothing new is in it.
    expect(webSearchChoiceSchema.parse(answered.choice)).toEqual(answered.choice);
    expect(choiceThere({ connection: false, added: [CONNECTION_SEARCH] })).toEqual({ added: [] });
    const asked = await service.searchService("task-1", CONNECTION_SEARCH as never, "query");
    expect(asked).toMatchObject({ searched: false, sources: [] });
    expect(sent).toEqual([]);
  });

  it("serves a crewmate there no search the connection alone would give", () => {
    const sent: string[] = [];
    const service = home(
      { codex: false, claude: false, exa: false, added: [CONNECTION_SEARCH] },
      sent,
    );
    const there = crewWebSearch(
      { webSearch: service, machines: { listsChange: () => true } as never },
      "task-1",
      claudeCrewmate("device-2"),
      claudeBinding,
    );
    expect(there.onWebSearch).toBeUndefined();
    expect(there.search).toBeNull();
    const here = service.served("anthropic-claude", "claude");
    expect(here.routed).toBe(true);
  });
});
