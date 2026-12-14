import type { CustomApiView } from "@shared/customApi";
import {
  type ConnectionSearchProblem,
  connectionSearchName,
  type SearchConnection,
  type WebSearchAddProblem,
} from "@shared/webSearch";
import { runCodexSearch } from "../pi/codexSearch";
import { type CustomApiFailure, customApiFailureOf } from "../pi/customApiPolicy";
import { usageFromMessage } from "../pi/piEvents";
import { LOCAL_MACHINE_ID, type SessionBinding, type SessionFactory } from "../session/session";
import type { SavedConnectionSearch } from "../storage/settingsStore";
import type { RowSearch, RowSearchOutcome } from "./webSearchService";

/**
 * The search service a person adds through one of their own custom
 * connections (docs/web-search.md, "A service through your connection"):
 * the hosted `web_search` tool on a model of that connection, sent on the
 * Responses protocol. OpenAI's Responses API documents the tool, and an
 * OpenAI-compatible gateway that speaks the protocol passes it on, so each
 * search is part 2's search session (`runCodexSearch`) on that connection's
 * account and model: its address, sign-in, headers, approved destination and
 * certificates are the connection's own, and the pages are read from the
 * provider's own stream, never from the model's words. It runs only on the
 * first mate's computer (`web-search-connection.md`).
 */

/** What the search reads of this computer's custom connections. */
export type ConnectionSearchFacts = {
  /** Every custom connection here, as its owner holds it now (`AccountVault.customViews`). */
  connections(): CustomApiView[];
  /** The provider an account runs on, or undefined once it is removed. */
  providerOf(accountId: string): string | undefined;
  /** Whether a model of a connection serves now (`AccountVault.customChecked`). */
  checked(accountId: string, modelId: string): boolean;
  bindAccount(accountId: string, providerId: string): Promise<SessionBinding>;
  pi?: Pick<SessionFactory, "open">;
};

/** What the one test search before an add asks; the connection's server sees it, nothing of the person's. */
// i18n-exempt: served to a model
export const CONNECTION_SEARCH_CHECK_QUERY = "What is today's date?";

/** The connection behind a saved service, or why it cannot search now. */
function connectionFor(
  facts: ConnectionSearchFacts,
  saved: SavedConnectionSearch,
): { view: CustomApiView; providerId: string } | { problem: ConnectionSearchProblem } {
  const view = facts.connections().find((each) => each.accountId === saved.account);
  const providerId = facts.providerOf(saved.account);
  if (!view || !providerId) return { problem: "removed" };
  if (view.protocol !== "openai-responses") return { problem: "not-responses" };
  if (!view.enabled) return { problem: "off" };
  if (!facts.checked(saved.account, saved.model)) return { problem: "unchecked" };
  return { view, providerId };
}

/** Why the saved service cannot search now, or nothing when it can. */
export function connectionSearchProblem(
  facts: ConnectionSearchFacts,
  saved: SavedConnectionSearch,
): ConnectionSearchProblem | undefined {
  const found = connectionFor(facts, saved);
  return "problem" in found ? found.problem : undefined;
}

/** The connection's name as Settings shows it, or nothing once it is removed. */
export function connectionLabel(facts: ConnectionSearchFacts, accountId: string) {
  return facts.connections().find((each) => each.accountId === accountId)?.label;
}

/** The connections a search service may be added through: on, on Responses, each with its models that serve now. */
export function searchConnections(facts: ConnectionSearchFacts): SearchConnection[] {
  return facts.connections().flatMap((view) => {
    const accountId = view.accountId;
    if (!accountId || !view.enabled || view.protocol !== "openai-responses") return [];
    const models = view.models
      .map((model) => model.id)
      .filter((model) => facts.checked(accountId, model));
    return models.length > 0 ? [{ accountId, label: view.label, models }] : [];
  });
}

// i18n-exempt: served to a crewmate model; why the row could not search
const PROBLEM_WORDS: Record<ConnectionSearchProblem, string> = {
  removed: "its connection was removed from Settings",
  off: "its connection is paused in Settings",
  "not-responses": "its connection no longer uses the Responses protocol",
  unchecked: "its model is no longer checked on its connection",
};

/** How a failed search through a connection reads to the crewmate, by what the connection refused. */
// i18n-exempt: served to a crewmate model
const FAILURE_WORDS: Partial<Record<CustomApiFailure, string>> = {
  "key-rejected": "the connection's sign-in was refused",
  "access-refused": "the connection's sign-in was refused",
  credential: "the connection's sign-in was refused",
  network: "the connection could not be reached",
  timeout: "the connection could not be reached",
  stalled: "the connection could not be reached",
  certificate: "the connection could not be reached",
  destination: "the connection could not be reached",
  redirect: "the connection could not be reached",
  server: "the connection's server could not complete the search",
  incompatible: "the connection did not run its hosted web search",
  malformed: "the connection did not run its hosted web search",
  "not-found": "the connection did not run its hosted web search",
};

/** Why a test search that did not run refuses the add, by what the connection refused. */
const CHECK_PROBLEMS: Partial<Record<CustomApiFailure, WebSearchAddProblem>> = {
  "key-rejected": "connection-refused",
  "access-refused": "connection-refused",
  credential: "connection-refused",
  "rate-limit": "connection-limited",
  network: "connection-unreachable",
  timeout: "connection-unreachable",
  stalled: "connection-unreachable",
  certificate: "connection-unreachable",
  destination: "connection-unreachable",
  redirect: "connection-unreachable",
  server: "connection-unreachable",
};

/** One search through the saved service's connection and model; never throws. */
async function searchThrough(
  facts: ConnectionSearchFacts,
  saved: SavedConnectionSearch,
  owner: string,
  query: string,
  signal?: AbortSignal,
): Promise<RowSearchOutcome & { category?: CustomApiFailure }> {
  const found = connectionFor(facts, saved);
  // i18n-exempt: served to a crewmate model
  const failed = (failure: string) => ({ searched: false, sources: [], failure });
  if ("problem" in found) return failed(PROBLEM_WORDS[found.problem]);
  const name = connectionSearchName(found.view.label);
  // i18n-exempt: served to a crewmate model
  if (!facts.pi) return { ...failed("this computer cannot open a search session"), name };
  let binding: SessionBinding;
  try {
    binding = await facts.bindAccount(saved.account, found.providerId);
  } catch {
    // i18n-exempt: served to a crewmate model
    return { ...failed("the connection did not bind"), name };
  }
  // i18n-exempt: served to a crewmate model
  if (binding.backend !== "pi") return { ...failed("the connection did not bind"), name };
  const model = { provider: found.providerId, id: saved.model };
  const outcome = await runCodexSearch(
    {
      open: facts.pi.open,
      runtime: binding.runtime,
      accountId: saved.account,
      machine: LOCAL_MACHINE_ID,
      owner,
      model,
      cwd: "/",
    },
    query,
    signal,
  );
  const usage = outcome.usage ? usageFromMessage({ usage: outcome.usage }) : undefined;
  const category = outcome.failure ? customApiFailureOf(outcome.failure) : undefined;
  const { usage: _usage, failure, ...rest } = outcome;
  return {
    ...rest,
    ...(category === "rate-limit"
      ? { limited: true as const }
      : failure
        ? { failure: (category && FAILURE_WORDS[category]) || failure }
        : {}),
    ...(category ? { category } : {}),
    ...(usage ? { usage } : {}),
    accountId: saved.account,
    model,
    name,
  };
}

/**
 * The list's row for the service through a connection: each search reads
 * the saved connection and model at the call, so a connection removed,
 * paused or changed since makes the row fail at once with why, sending nothing.
 */
export function connectionSearchRow(
  facts: ConnectionSearchFacts,
  saved: () => SavedConnectionSearch | undefined,
): RowSearch {
  return async (caller, query, signal) => {
    const now = saved();
    // i18n-exempt: served to a crewmate model
    if (!now) return { searched: false, sources: [], failure: "it is not added" };
    const { category: _category, ...outcome } = await searchThrough(
      facts,
      now,
      caller.taskId,
      query,
      signal,
    );
    return outcome;
  };
}

/**
 * The one test search before the service is added, with the model it would
 * search with: nothing when the connection ran its hosted web search, else
 * why it cannot be added. A check, as a model's check is, so nothing is booked.
 */
export async function checkConnectionSearch(
  facts: ConnectionSearchFacts,
  saved: SavedConnectionSearch,
): Promise<WebSearchAddProblem | undefined> {
  const problem = connectionSearchProblem(facts, saved);
  if (problem) return problem;
  const outcome = await searchThrough(facts, saved, "firstmate", CONNECTION_SEARCH_CHECK_QUERY);
  if (outcome.searched || outcome.sources.length > 0) return undefined;
  if (outcome.limited) return "connection-limited";
  return (outcome.category && CHECK_PROBLEMS[outcome.category]) || "no-hosted-search";
}
