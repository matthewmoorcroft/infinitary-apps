import { z } from "zod";
import {
  type BackendId,
  CLAUDE_PROVIDER_ID,
  CODEX_PROVIDER_ID,
  type CrewSearch,
  crewSearchFor,
} from "./providers";

/**
 * The search services a person adds to the list with a key of their own
 * (INF-10079's approved plan, part 4): Brave Search, and Exa under the
 * person's own key, apart from Exa Free.
 */
export const KEYED_SEARCH_SERVICES = ["brave", "exa-key"] as const;
export type KeyedSearchService = (typeof KEYED_SEARCH_SERVICES)[number];
export const keyedSearchServiceSchema = z.enum(KEYED_SEARCH_SERVICES);

/**
 * The search service a person adds through one of their own custom
 * connections on the Responses protocol: the hosted `web_search` tool on a
 * model of that connection, with no key of its own (docs/web-search.md,
 * "A service through your connection"). It runs only on the first mate's
 * computer (`web-search-connection.md`).
 */
export const CONNECTION_SEARCH = "connection";

/** Every service a person may add, each at most once. */
export const SEARCH_SERVICES = [...KEYED_SEARCH_SERVICES, CONNECTION_SEARCH] as const;
export type SearchService = (typeof SEARCH_SERVICES)[number];
export const searchServiceSchema = z.enum(SEARCH_SERVICES);

export function isKeyedSearchService(row: string): row is KeyedSearchService {
  return (KEYED_SEARCH_SERVICES as readonly string[]).includes(row);
}

/**
 * The Web search list in Settings → Intelligence (INF-10079's approved plan,
 * parts 3 and 4; docs/web-search.md): the places a crewmate's web search may
 * go. Codex and Claude are the person's own plans and show while an account
 * of theirs is connected; the services the person added follow, in the order
 * added; Exa Free, Exa's public search with no account, always shows and
 * comes last. `listedRows` gives one choice's order.
 */
export const WEB_SEARCH_ROWS = ["codex", "claude", ...SEARCH_SERVICES, "exa"] as const;
export type WebSearchRow = (typeof WEB_SEARCH_ROWS)[number];

/** Each row's name in the answers a crewmate reads and the lines that show its search. */
// i18n-exempt: served to a crewmate model; the rows' own names
export const WEB_SEARCH_SOURCE_NAMES: Record<WebSearchRow, string> = {
  codex: "Codex",
  claude: "Claude",
  brave: "Brave Search",
  "exa-key": "Exa",
  // The connection's own name stands in for it wherever it is known (`connectionSearchName`).
  connection: "your connection",
  exa: "Exa Free",
};

/**
 * The name a search through a connection is served under: the connection's
 * own name on one line, without the marks the answer's first words use, so
 * the line that shows the search can read it back.
 */
export function connectionSearchName(label: string): string {
  const name = label
    .replace(/["\\:]/g, " ")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters never reach an answer's first words
    .replace(/[\u0000-\u001f\u007f\s]+/g, " ")
    .trim()
    .slice(0, 64)
    .trim();
  return name || WEB_SEARCH_SOURCE_NAMES.connection;
}

export const webSearchRowSchema = z.enum(WEB_SEARCH_ROWS);

export function isSearchService(row: WebSearchRow): row is SearchService {
  return (SEARCH_SERVICES as readonly string[]).includes(row);
}

/** A plan row's provider: an account of it serves that row's searches. */
export const WEB_SEARCH_PLAN_PROVIDERS = {
  codex: CODEX_PROVIDER_ID,
  claude: CLAUDE_PROVIDER_ID,
} as const satisfies Partial<Record<WebSearchRow, string>>;
export type WebSearchPlanRow = keyof typeof WEB_SEARCH_PLAN_PROVIDERS;

/**
 * The choice: each row's switch, a row never switched absent, and the
 * services added, in the order added. An absent switch is allowed:
 * connected plans start allowed, an added service starts allowed, and Exa
 * Free starts allowed (the captain's `exa_default` answer on the plan),
 * since it answers only when nothing above it can. A service's key is never
 * part of it: `SettingsStore` keeps only its Secrets reference, beside it.
 */
export const webSearchChoiceSchema = z
  .object({
    codex: z.boolean(),
    claude: z.boolean(),
    brave: z.boolean(),
    "exa-key": z.boolean(),
    connection: z.boolean(),
    exa: z.boolean(),
    added: z.array(searchServiceSchema),
  })
  .partial();
export type WebSearchChoice = z.infer<typeof webSearchChoiceSchema>;

/** The rows of a choice in list order: plans, the services added in the order added, Exa Free. */
export function listedRows(choice: WebSearchChoice): WebSearchRow[] {
  const added = [...new Set(choice.added ?? [])];
  return ["codex", "claude", ...added, "exa"];
}

/** Whether a row's switch is on under a choice. */
export function rowAllowed(choice: WebSearchChoice, row: WebSearchRow): boolean {
  return choice[row] !== false;
}

/**
 * Why a search service through a connection cannot search now: its
 * connection was removed, is paused, no longer speaks the Responses
 * protocol, or no longer has the model checked.
 */
export const connectionSearchProblemSchema = z.enum([
  "removed",
  "off",
  "not-responses",
  "unchecked",
]);
export type ConnectionSearchProblem = z.infer<typeof connectionSearchProblemSchema>;

/** A custom connection on the Responses protocol a search service may be added through, with its checked models. */
export const searchConnectionSchema = z.object({
  accountId: z.string().max(256),
  label: z.string().max(128),
  models: z.array(z.string().max(256)).max(500),
});
export type SearchConnection = z.infer<typeof searchConnectionSchema>;

/**
 * The list as Settings draws it: the rows shown, in order, each with its
 * switch, an added service's row saying when its service refused its key,
 * and the row through a connection naming it, its model and why it cannot
 * search now; then the services the person may still add, while Secrets can
 * keep a key here or a connection can search, and the connections one may
 * be added through (an older home answers none of these).
 */
export const webSearchViewSchema = z.object({
  rows: z.array(
    z.object({
      id: webSearchRowSchema,
      allowed: z.boolean(),
      refused: z.literal(true).optional(),
      connection: z
        .object({
          label: z.string().max(128),
          model: z.string().max(256),
          problem: connectionSearchProblemSchema.optional(),
        })
        .optional(),
    }),
  ),
  addable: z.array(searchServiceSchema).optional(),
  connections: z.array(searchConnectionSchema).max(100).optional(),
});
export type WebSearchView = z.infer<typeof webSearchViewSchema>;

/** What the list knows of the service through a connection: the one added, and those it may be added through. */
export type WebSearchViewConnection = {
  saved?: { label: string; model: string; problem?: ConnectionSearchProblem };
  offered: SearchConnection[];
};

/**
 * The list shown: a plan row only while connected, each added service, Exa
 * Free always, last. `refused` names the services whose key was refused;
 * `canKeep` is whether this home can keep a key in Secrets; `connection`
 * is the service through a connection, absent where none can be added.
 */
export function webSearchView(
  choice: WebSearchChoice,
  connected: (row: WebSearchPlanRow) => boolean,
  services: {
    refused: (service: KeyedSearchService) => boolean;
    canKeep: boolean;
    connection?: WebSearchViewConnection;
  } = {
    refused: () => false,
    canKeep: false,
  },
): WebSearchView {
  const rows = listedRows(choice).filter(
    (row) =>
      row === "exa" ||
      isKeyedSearchService(row) ||
      (row === CONNECTION_SEARCH ? services.connection?.saved !== undefined : connected(row)),
  );
  const saved = services.connection?.saved;
  const offered = services.connection?.offered ?? [];
  const addable: SearchService[] = [
    ...(services.canKeep ? KEYED_SEARCH_SERVICES.filter((service) => !rows.includes(service)) : []),
    ...(!rows.includes(CONNECTION_SEARCH) && offered.length > 0
      ? [CONNECTION_SEARCH as SearchService]
      : []),
  ];
  return {
    rows: rows.map((id) => ({
      id,
      allowed: rowAllowed(choice, id),
      ...(isKeyedSearchService(id) && services.refused(id) ? { refused: true as const } : {}),
      ...(id === CONNECTION_SEARCH && saved ? { connection: saved } : {}),
    })),
    ...(services.canKeep || addable.length > 0 ? { addable } : {}),
    ...(addable.includes(CONNECTION_SEARCH) ? { connections: offered } : {}),
  };
}

/**
 * What one search with an added service came to, as a computer that runs
 * work hears it from the home: the pages, or whether the service was
 * limited, refused the key or failed, in fixed words.
 */
export const serviceSearchOutcomeSchema = z.object({
  searched: z.boolean(),
  sources: z
    .array(
      z.object({
        title: z.string().max(2_000),
        url: z.string().max(8_000),
        excerpt: z.string().max(8_000),
      }),
    )
    .max(20),
  limited: z.literal(true).optional(),
  refused: z.literal(true).optional(),
  failure: z.string().max(500).optional(),
});
export type ServiceSearchOutcome = z.infer<typeof serviceSearchOutcomeSchema>;

/**
 * Why a service was not added: no key typed, no Secrets in this run, or
 * Secrets could not keep it now; for a service through a connection, why
 * that connection or model cannot search (`connectionSearchProblemSchema`),
 * or what its one test search came to: the connection refused its sign-in,
 * was limited, could not be reached, or answered without the hosted search.
 */
export const webSearchAddProblemSchema = z.enum([
  "empty",
  "no-secrets",
  "secrets-locked",
  "removed",
  "off",
  "not-responses",
  "unchecked",
  "connection-refused",
  "connection-limited",
  "connection-unreachable",
  "no-hosted-search",
]);
export type WebSearchAddProblem = z.infer<typeof webSearchAddProblemSchema>;

/** What adding a service answers: the list as it now stands, or why nothing was added. */
export const webSearchAddedSchema = z.discriminatedUnion("added", [
  z.object({ added: z.literal(true), view: webSearchViewSchema }),
  z.object({ added: z.literal(false), problem: webSearchAddProblemSchema }),
]);
export type WebSearchAdded = z.infer<typeof webSearchAddedSchema>;

/** The row a crewmate's own provider is, when it is one. */
export function ownSearchRow(
  providerId: string | undefined,
  backend: BackendId,
): WebSearchPlanRow | undefined {
  if (backend === "claude") return "claude";
  if (backend === "pi" && providerId === CODEX_PROVIDER_ID) return "codex";
  return undefined;
}

/**
 * The rows one search may go to, in the order it tries them: the crewmate's
 * own provider's row first when it is on, then every other row that is on,
 * in the list's order, a plan row or an added service only while it can
 * serve. A row that is off, or a service not added, is never among them,
 * whatever else holds: this is the rule that no query reaches a row that is
 * off (`webSearchRoute.test.ts` checks it in every case). The own row needs
 * no connected account here: the crewmate runs on one.
 */
export function searchOrder(
  choice: WebSearchChoice,
  serves: (row: Exclude<WebSearchRow, "exa">) => boolean,
  own?: WebSearchPlanRow,
): WebSearchRow[] {
  const listed = listedRows(choice).filter(
    (row) => row !== own && rowAllowed(choice, row) && (row === "exa" || serves(row)),
  );
  return own && rowAllowed(choice, own) ? [own, ...listed] : listed;
}

/**
 * What a crewmate session is served for web search as it opens: the search
 * its words name, whether its provider's own search stays (Claude's client
 * WebSearch, Codex's app search), and whether it gets the app's routed
 * `web_search`. A Claude crewmate whose row is on keeps WebSearch; one whose
 * row is off loses it and gets `web_search` while any other row is on.
 * Every Pi crewmate gets `web_search` while a row it may reach is on, and
 * Antigravity's program keeps its own search, which the app cannot route.
 */
export type ServedWebSearch = {
  words: CrewSearch | null;
  providerSearch: boolean;
  routed: boolean;
};

export const ROUTED_SEARCH: CrewSearch = { tool: "web_search" }; // i18n-exempt: a tool's own name

export function servedWebSearch(
  choice: WebSearchChoice,
  serves: (row: Exclude<WebSearchRow, "exa">) => boolean,
  providerId: string | undefined,
  backend: BackendId,
): ServedWebSearch {
  if (backend === "antigravity")
    return { words: crewSearchFor(providerId, backend), providerSearch: true, routed: false };
  const own = ownSearchRow(providerId, backend);
  if (backend === "claude" && own && rowAllowed(choice, own))
    return { words: crewSearchFor(providerId, backend), providerSearch: true, routed: false };
  const routed = searchOrder(choice, serves, own).length > 0;
  return { words: routed ? ROUTED_SEARCH : null, providerSearch: false, routed };
}
