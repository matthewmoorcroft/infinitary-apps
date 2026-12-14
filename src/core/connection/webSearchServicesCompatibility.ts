import { CONNECTION_SEARCH, isSearchService, type WebSearchView } from "@shared/webSearch";
import { contractChange, listsChange } from "./contractChanges";

/**
 * Search services a person adds with their own key (`web-search-services.md`).
 * A view from before the change reads the Web search list's row ids as a
 * closed set, so one added service would leave its Web search list unreadable
 * there; its key's Secrets entry is `secretConsumersFor`'s.
 */
export const WEB_SEARCH_SERVICES = contractChange("web-search-services");

/** The search service through a custom connection (`web-search-connection.md`), a row id of its own. */
export const WEB_SEARCH_CONNECTION = contractChange("web-search-connection");

const WEB_SEARCH_VIEWS = new Set([
  "inf:settings:web-search:get",
  "inf:settings:web-search:set",
  "inf:settings:web-search:remove",
]);

/**
 * An answer as a view without the changes reads it: the Web search list
 * without the added services' rows or what may be added, or, for a view
 * with added services but not the one through a connection, without that
 * service's row, its place among what may be added and its connections.
 */
export function webSearchServicesFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (!value || typeof value !== "object") return value;
  // An added keyed service answers the list too, inside its answer.
  if (channel === "inf:settings:web-search:add") {
    const added = value as { added?: unknown; view?: unknown };
    return added.added === true && added.view
      ? { ...added, view: webSearchServicesFor("inf:settings:web-search:get", added.view, changes) }
      : value;
  }
  if (!WEB_SEARCH_VIEWS.has(channel)) return value;
  const view = value as WebSearchView;
  if (!Array.isArray(view.rows)) return value;
  if (!listsChange(changes, WEB_SEARCH_SERVICES)) {
    const { addable: _addable, connections: _connections, ...rest } = view;
    return { ...rest, rows: view.rows.filter((row) => !isSearchService(row.id)) };
  }
  if (listsChange(changes, WEB_SEARCH_CONNECTION)) return value;
  const { connections: _connections, addable, ...rest } = view;
  return {
    ...rest,
    rows: view.rows.filter((row) => row.id !== CONNECTION_SEARCH),
    ...(addable ? { addable: addable.filter((service) => service !== CONNECTION_SEARCH) } : {}),
  };
}
