import type { WebSearchAddProblem, WebSearchViewConnection } from "@shared/webSearch";
import type { SettingsStore } from "../storage/settingsStore";
import {
  type ConnectionSearchFacts,
  checkConnectionSearch,
  connectionLabel,
  connectionSearchProblem,
  searchConnections,
} from "./connectionSearch";
import { exaFreeUrl } from "./exaSearch";
import { type HomeWebSearchOptions, homeWebSearch } from "./homeWebSearch";
import { keyedServiceUrl } from "./keyedSearch";
import { type SearchKeys, type SearchKeysDeps, searchKeys } from "./searchKeys";
import type { HomeWebSearch } from "./webSearchService";

/** The service through a custom connection (docs/web-search.md, "A service through your connection"). */
export type WebSearchConnection = {
  /** What the Web search list shows of it: the one added, and the connections it may be added through. */
  view(): WebSearchViewConnection;
  /** Runs one test search through the connection and model, and adds the service only when it searched. */
  add(
    accountId: string,
    modelId: string,
  ): Promise<{ added: true } | { added: false; problem: WebSearchAddProblem }>;
};

/**
 * The home's web search beside `services.ts`, so that file stays under the
 * size line: the services the person adds with their own keys, kept in
 * Secrets, the service through one of their custom connections, and the
 * app's routed search from the Web search list (docs/web-search.md).
 */
export function openHomeWebSearch(
  options: Omit<HomeWebSearchOptions, "choice" | "exaUrl" | "services" | "fetch" | "connection"> & {
    keys: SearchKeysDeps["keys"];
    settings: SearchKeysDeps["settings"] &
      Pick<SettingsStore, "getWebSearch" | "getWebSearchConnection" | "addWebSearchConnection">;
    /** This home's custom connections, as their owner holds them now. */
    connections: Omit<ConnectionSearchFacts, "pi" | "bindAccount">;
    packaged: boolean;
  },
): {
  webSearchKeys: SearchKeys;
  webSearch: HomeWebSearch;
  webSearchConnection: WebSearchConnection;
} {
  const { keys, settings, packaged, connections, ...search } = options;
  const webSearchKeys = searchKeys({
    keys,
    settings,
    urls: {
      brave: keyedServiceUrl("brave", packaged),
      "exa-key": keyedServiceUrl("exa-key", packaged),
    },
  });
  const facts: ConnectionSearchFacts = {
    ...connections,
    ...(search.sessions.pi ? { pi: search.sessions.pi } : {}),
    bindAccount: search.bindAccount,
  };
  const webSearch = homeWebSearch({
    ...search,
    services: webSearchKeys,
    connection: { facts: connections, saved: () => settings.getWebSearchConnection() },
    choice: () => settings.getWebSearch(),
    exaUrl: exaFreeUrl(packaged),
  });
  const webSearchConnection: WebSearchConnection = {
    view() {
      const saved = settings.getWebSearchConnection();
      const problem = saved ? connectionSearchProblem(facts, saved) : undefined;
      return {
        ...(saved
          ? {
              saved: {
                label: connectionLabel(facts, saved.account) ?? "",
                model: saved.model,
                ...(problem ? { problem } : {}),
              },
            }
          : {}),
        offered: searchConnections(facts),
      };
    },
    async add(accountId, modelId) {
      const saved = { account: accountId, model: modelId };
      const problem = await checkConnectionSearch(facts, saved);
      if (problem) return { added: false, problem };
      settings.addWebSearchConnection(accountId, modelId);
      return { added: true };
    },
  };
  return { webSearchKeys, webSearch, webSearchConnection };
}
