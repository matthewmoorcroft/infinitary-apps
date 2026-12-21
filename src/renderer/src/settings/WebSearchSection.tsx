import * as m from "@shared/i18n/messages.generated";
import {
  CONNECTION_SEARCH,
  type ConnectionSearchProblem,
  isKeyedSearchService,
  isSearchService,
  type KeyedSearchService,
  type SearchConnection,
  type SearchService,
  WEB_SEARCH_SOURCE_NAMES,
  type WebSearchAdded,
  type WebSearchAddProblem,
  type WebSearchRow,
  type WebSearchView,
} from "@shared/webSearch";
import { useEffect, useId, useRef, useState } from "react";
import { Button, focusWithRing, SecretField, Switch } from "../design";
import {
  ROW_GAP,
  SECTION_GAP,
  SETTINGS_QUIET_TEXT,
  SectionLabel,
  SettingError,
  SettingRow,
} from "./settingRows";
import { useFocusAfter } from "./UsageConnectionRow";
import "./usageConnection.css";
import { useHereAs } from "../devices/useFirstMatePlace";
import { useDeviceSignIns } from "./useDeviceSignIns";
import { useSettingSave } from "./useSettingSave";

/** Each row's name, what it spends and where its queries go; the row through a connection names its own. */
const ROW_WORDS: Record<
  Exclude<WebSearchRow, typeof CONNECTION_SEARCH>,
  { name: () => string; uses: () => string; where: () => string }
> = {
  codex: {
    // i18n-exempt: a product's own name
    name: () => "Codex",
    uses: () => m.settingsWebSearchCodexUses(),
    where: () => m.settingsWebSearchCodexWhere(),
  },
  claude: {
    // i18n-exempt: a product's own name
    name: () => "Claude",
    uses: () => m.settingsWebSearchClaudeUses(),
    where: () => m.settingsWebSearchClaudeWhere(),
  },
  brave: {
    name: () => WEB_SEARCH_SOURCE_NAMES.brave,
    uses: () => m.settingsWebSearchKeyUses(),
    where: () => m.settingsWebSearchBraveWhere(),
  },
  "exa-key": {
    name: () => WEB_SEARCH_SOURCE_NAMES["exa-key"],
    uses: () => m.settingsWebSearchKeyUses(),
    where: () => m.settingsWebSearchExaKeyWhere(),
  },
  exa: {
    name: () => m.settingsWebSearchExaName(),
    uses: () => m.settingsWebSearchExaUses(),
    where: () => m.settingsWebSearchExaWhere(),
  },
};

type ViewRow = WebSearchView["rows"][number];

/** A row's name, and what it spends and where its queries go, on one line. */
function rowWords(row: ViewRow): { name: string; description: string } {
  if (row.id !== CONNECTION_SEARCH) {
    const words = ROW_WORDS[row.id];
    return { name: words.name(), description: `${words.uses()} · ${words.where()}` };
  }
  const connection = row.connection;
  return {
    name: connection?.label || m.settingsWebSearchConnectionGoneName(),
    description: `${m.settingsWebSearchConnectionUses({ model: connection?.model ?? "" })} · ${m.settingsWebSearchConnectionWhere()}`,
  };
}

/** What each service's add button says. */
const ADD_WORDS: Record<SearchService, () => string> = {
  brave: () => WEB_SEARCH_SOURCE_NAMES.brave,
  "exa-key": () => m.settingsWebSearchAddExaKey(),
  connection: () => m.settingsWebSearchAddConnection(),
};

const PROBLEM_WORDS: Record<WebSearchAddProblem, () => string> = {
  empty: m.settingsWebSearchProblemEmpty,
  "no-secrets": m.settingsWebSearchProblemNoSecrets,
  "secrets-locked": m.settingsWebSearchProblemSecretsLocked,
  removed: m.settingsWebSearchProblemRemoved,
  off: m.settingsWebSearchProblemOff,
  "not-responses": m.settingsWebSearchProblemNotResponses,
  unchecked: m.settingsWebSearchProblemUnchecked,
  "connection-refused": m.settingsWebSearchProblemConnectionRefused,
  "connection-limited": m.settingsWebSearchProblemConnectionLimited,
  "connection-unreachable": m.settingsWebSearchProblemConnectionUnreachable,
  "no-hosted-search": m.settingsWebSearchProblemNoHostedSearch,
};

/** Why the row through a connection cannot search now, on its row. */
const CONNECTION_PROBLEM_WORDS: Record<ConnectionSearchProblem, (model: string) => string> = {
  removed: () => m.settingsWebSearchConnectionProblemRemoved(),
  off: () => m.settingsWebSearchConnectionProblemOff(),
  "not-responses": () => m.settingsWebSearchConnectionProblemNotResponses(),
  unchecked: (model) => m.settingsWebSearchConnectionProblemUnchecked({ model }),
};

const LIST = "[data-web-search-list]";

/**
 * The Web search list (docs/web-search.md): the sources crewmates search
 * with instead of opening a browser, each with a switch. A plan row shows
 * only while its plan is connected here or on a computer that runs work; Exa
 * Free always shows, last. The list is read again whenever those accounts
 * change (`accountsKey` here, `thereKey` on the computers). Saves queue in
 * order, so the switch stays enabled and keeps keyboard focus. A service the
 * person adds takes a key, kept in Secrets (docs/web-search.md, "Services you
 * add"), or goes through one of their custom connections, picked with its
 * model ("A service through your connection"); its Remove asks on its row.
 */
export function WebSearchSection({ accountsKey }: { accountsKey: string }) {
  const save = useSettingSave(() => window.infinitary.settings.getWebSearch());
  const thereKey = useDeviceSignIns()
    .flatMap((device) => device.signIns?.accounts ?? [])
    .map((account) => `${account.providerId}:${account.id}:${account.enabled ? 1 : 0}`)
    .join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the keys are the reason to read again
  useEffect(() => {
    void save.refresh();
  }, [save.refresh, accountsKey, thereKey]);
  const rows = save.value?.rows ?? [];
  const addable = save.value?.addable ?? [];
  const connections = save.value?.connections ?? [];
  const [armed, setArmed] = useState<SearchService | null>(null);
  const [adding, setAdding] = useState<SearchService | null>(null);
  const focusAfter = useFocusAfter(() => document.querySelector(LIST), [save.value, armed, adding]);
  const removed = (service: SearchService) => {
    void save
      .save(() =>
        window.infinitary.settings.removeWebSearchService(service).catch(() => {
          throw new Error(m.settingsWebSearchSaveFailed());
        }),
      )
      .then((done) => {
        setArmed(null);
        // The next service's Remove, or the add button the removal brought back.
        if (done) focusAfter(`[data-web-search-add="${service}"]`);
      });
  };
  return (
    // A section of its own between Models and the rows under it: the board
    // spaces its blocks by a row's gap, so the rest of a section's gap is added here.
    <section
      data-web-search-list=""
      style={{
        display: "flex",
        flexDirection: "column",
        marginBlock: `calc(${SECTION_GAP} - ${ROW_GAP})`,
      }}
    >
      <SectionLabel>{m.settingsWebSearchHeading()}</SectionLabel>
      <p
        style={{
          margin: 0,
          marginBottom: ROW_GAP,
          fontSize: "var(--text-sm)",
          color: SETTINGS_QUIET_TEXT,
        }}
      >
        {m.settingsWebSearchIntro()}
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}>
        {rows.map((row, index) => {
          const { name, description } = rowWords(row);
          return (
            <SettingRow
              key={row.id}
              id={`web-search-${row.id}`}
              // One error line, under the last row, so a failed save shows once.
              error={index === rows.length - 1 ? save.error : null}
              title={name}
              description={description}
              detail={
                isSearchService(row.id) ? (
                  <ServiceDetail
                    service={row.id}
                    name={name}
                    refused={row.refused === true}
                    problem={
                      row.connection?.problem
                        ? CONNECTION_PROBLEM_WORDS[row.connection.problem](row.connection.model)
                        : null
                    }
                    armed={armed === row.id}
                    onRemove={() => removed(row.id as SearchService)}
                    onKeep={() => {
                      setArmed(null);
                      focusAfter(`[data-web-search-remove="${row.id}"]`);
                    }}
                  />
                ) : undefined
              }
              control={
                <div className="fm-usage-conn-acts">
                  {isSearchService(row.id) && armed !== row.id ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      data-web-search-remove={row.id}
                      aria-label={m.settingsWebSearchRemoveService({ service: name })}
                      onClick={() => {
                        setArmed(row.id as SearchService);
                        focusAfter(`[data-web-search-confirm="${row.id}"]`);
                      }}
                    >
                      {m.settingsWebSearchRemove()}
                    </Button>
                  ) : null}
                  <Switch
                    aria-label={m.settingsWebSearchAllow({ source: name })}
                    checked={row.allowed}
                    onChange={(allowed) =>
                      void save.save(() =>
                        window.infinitary.settings.setWebSearch(row.id, allowed).catch(() => {
                          throw new Error(m.settingsWebSearchSaveFailed());
                        }),
                      )
                    }
                  />
                </div>
              }
            />
          );
        })}
      </div>
      {addable.length > 0 || adding ? (
        <div data-web-search-add-area="" style={{ marginTop: "var(--space-3)" }}>
          <div
            style={{
              fontSize: "var(--text-sm)",
              color: SETTINGS_QUIET_TEXT,
              marginBottom: "var(--space-2)",
            }}
          >
            {m.settingsWebSearchAddHeading()}
          </div>
          {adding === CONNECTION_SEARCH ? (
            <AddConnectionForm
              connections={connections}
              onClose={() => {
                setAdding(null);
                focusAfter(`[data-web-search-add="${CONNECTION_SEARCH}"]`);
              }}
              onAdded={(view) => {
                save.apply(view);
                setAdding(null);
                focusAfter(`[data-web-search-remove="${CONNECTION_SEARCH}"]`);
              }}
            />
          ) : adding ? (
            <AddServiceForm
              service={adding}
              onClose={() => {
                const service = adding;
                setAdding(null);
                focusAfter(`[data-web-search-add="${service}"]`);
              }}
              onAdded={(view) => {
                const service = adding;
                save.apply(view);
                setAdding(null);
                focusAfter(`[data-web-search-remove="${service}"]`);
              }}
            />
          ) : (
            <div className="fm-usage-conn-acts">
              {addable.map((service) => (
                <Button
                  key={service}
                  variant="secondary"
                  size="sm"
                  data-web-search-add={service}
                  onClick={() => {
                    setArmed(null);
                    setAdding(service);
                  }}
                >
                  {`+ ${ADD_WORDS[service]()}`}
                </Button>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

/**
 * An added service's row detail: its refused key, or why the service through
 * a connection cannot search now, and the question its Remove asks.
 */
function ServiceDetail({
  service,
  name,
  refused,
  problem,
  armed,
  onRemove,
  onKeep,
}: {
  service: SearchService;
  name: string;
  refused: boolean;
  problem: string | null;
  armed: boolean;
  onRemove: () => void;
  onKeep: () => void;
}) {
  if (!refused && !problem && !armed) return null;
  return (
    <>
      {problem ? (
        <div
          data-web-search-problem={service}
          style={{ marginTop: "var(--space-1)", fontSize: "var(--text-sm)", color: "var(--warn)" }}
        >
          {problem}
        </div>
      ) : null}
      {refused ? (
        <div
          data-web-search-refused={service}
          style={{ marginTop: "var(--space-1)", fontSize: "var(--text-sm)", color: "var(--warn)" }}
        >
          {m.settingsWebSearchRefused({ service: name })}
        </div>
      ) : null}
      {armed ? (
        <div className="fm-usage-conn-remove">
          <p>
            {isKeyedSearchService(service)
              ? m.settingsWebSearchRemoveWarning({ service: name })
              : m.settingsWebSearchConnectionRemoveWarning({ service: name })}
          </p>
          <div className="fm-usage-conn-acts">
            <Button
              variant="secondary"
              size="sm"
              data-web-search-confirm={service}
              onClick={onRemove}
            >
              {m.settingsWebSearchRemoveConfirm()}
            </Button>
            <Button variant="ghost" size="sm" onClick={onKeep}>
              {m.settingsWebSearchKeep()}
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * The key for a service being added, in a hidden field with no reveal: the
 * window sends it once, to be kept in Secrets, and never reads it back.
 * Escape cancels.
 */
function AddServiceForm({
  service,
  onClose,
  onAdded,
}: {
  service: KeyedSearchService;
  onClose: () => void;
  onAdded: (view: WebSearchView) => void;
}) {
  const id = useId();
  const name = WEB_SEARCH_SOURCE_NAMES[service];
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const here = useHereAs();
  const add = () => {
    setSaving(true);
    setProblem(null);
    void window.infinitary.settings
      .addWebSearchService(service, key)
      .then((added) => {
        if (added.added) onAdded(added.view);
        else setProblem(here(PROBLEM_WORDS[added.problem]()));
      })
      .catch(() => setProblem(m.settingsWebSearchAddFailed()))
      .finally(() => setSaving(false));
  };
  return (
    <form
      className="fm-usage-conn-form"
      data-web-search-form={service}
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // The settings window closes on Escape too; here it only closes the form.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="fm-usage-conn-field">
        <label htmlFor={`${id}-key`}>{m.settingsWebSearchKeyField({ service: name })}</label>
        <SecretField
          id={`${id}-key`}
          value={key}
          onValue={setKey}
          autoFocus
          spellCheck={false}
          autoComplete="off"
        />
        <span className="fm-usage-conn-hint">{m.settingsWebSearchKeyHint({ service: name })}</span>
      </div>
      <SettingError error={problem} surface="web-search-add" />
      <div className="fm-usage-conn-acts">
        <Button type="submit" variant="primary" size="sm" disabled={saving || !key.trim()}>
          {m.settingsWebSearchAdd()}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {m.settingsWebSearchCancel()}
        </Button>
      </div>
    </form>
  );
}

/**
 * The service through a connection being added: one of the connections on
 * the Responses API protocol and one of its checked models, picked from the
 * lists the home answered. Add runs one test search through it, which may
 * take a while, so the form says so. Escape cancels.
 */
function AddConnectionForm({
  connections,
  onClose,
  onAdded,
}: {
  connections: SearchConnection[];
  onClose: () => void;
  onAdded: (view: WebSearchView) => void;
}) {
  const id = useId();
  const [accountId, setAccountId] = useState(connections[0]?.accountId ?? "");
  const models = connections.find((each) => each.accountId === accountId)?.models ?? [];
  const [model, setModel] = useState(models[0] ?? "");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The form opens with the keyboard on its first choice, as the key form's field does.
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (first.current) focusWithRing(first.current);
  }, []);
  const add = () => {
    setSaving(true);
    setProblem(null);
    void window.infinitary.settings
      .addWebSearchConnection(accountId, model)
      .then((added: WebSearchAdded) => {
        if (added.added) onAdded(added.view);
        else setProblem(PROBLEM_WORDS[added.problem]());
      })
      .catch(() => setProblem(m.settingsWebSearchAddFailed()))
      .finally(() => setSaving(false));
  };
  return (
    <form
      className="fm-usage-conn-form"
      data-web-search-form={CONNECTION_SEARCH}
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // The settings window closes on Escape too; here it only closes the form.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="fm-usage-conn-field">
        <label htmlFor={`${id}-connection`}>{m.settingsWebSearchConnectionField()}</label>
        <select
          id={`${id}-connection`}
          ref={first}
          value={accountId}
          disabled={saving}
          onChange={(event) => {
            const next = event.target.value;
            setAccountId(next);
            setModel(connections.find((each) => each.accountId === next)?.models[0] ?? "");
          }}
        >
          {connections.map((connection) => (
            <option key={connection.accountId} value={connection.accountId}>
              {connection.label}
            </option>
          ))}
        </select>
      </div>
      <div className="fm-usage-conn-field">
        <label htmlFor={`${id}-model`}>{m.settingsWebSearchConnectionModelField()}</label>
        <select
          id={`${id}-model`}
          value={model}
          disabled={saving}
          onChange={(event) => setModel(event.target.value)}
        >
          {models.map((each) => (
            <option key={each} value={each}>
              {each}
            </option>
          ))}
        </select>
        <span className="fm-usage-conn-hint">
          {saving ? m.settingsWebSearchConnectionTesting() : m.settingsWebSearchConnectionHint()}
        </span>
      </div>
      <SettingError error={problem} surface="web-search-add" />
      <div className="fm-usage-conn-acts">
        <Button type="submit" variant="primary" size="sm" disabled={saving || !accountId || !model}>
          {m.settingsWebSearchAdd()}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {m.settingsWebSearchCancel()}
        </Button>
      </div>
    </form>
  );
}
