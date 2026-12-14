import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  customResponsesCall,
  customResponsesText,
  responseFrame,
  sendCustomStream,
} from "../../../tests/helpers/customApiDialect";
import { input, vault } from "../pi/customApiAccountsFixture";
import { createPiSessionFactory } from "../pi/session";
import type { ModelRuntime } from "../pi/types";
import { LOCAL_MACHINE_ID } from "../session/session";
import {
  type ConnectionSearchFacts,
  checkConnectionSearch,
  connectionSearchProblem,
  connectionSearchRow,
  searchConnections,
} from "./connectionSearch";

/**
 * The search service through a custom connection (docs/web-search.md, "A
 * service through your connection"), end to end on a real connection and a
 * real Pi session: a local stand-in for an OpenAI-compatible gateway's
 * Responses address answers the connection's model check as a server does,
 * and a request carrying the hosted `web_search` tool with a hosted search
 * call and an answer citing pages, in the event shapes the Responses API
 * streams. Every value is invented.
 */

type Body = Record<string, unknown>;
type Search = "search" | "answer-only" | "refuse" | "limit";

const QUERY = "electron browserwindow showInactive";
const CITED = "https://docs.example.org/api/browser-window";
const LISTED = "https://forum.example.org/t/show-inactive/42";
/** An address the model wrote in its words but never cited: never a page. */
const WRITTEN = "https://written.example.org/not-a-source";
const ANSWER = `BrowserWindow has win.showInactive(), which shows a window without focusing it. ([docs.example.org](${CITED})) See also ${WRITTEN}.`;

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

/** The hosted search's stream: a search call, then an answer whose one citation is a page. */
function searchStream(): string {
  const call = {
    type: "web_search_call",
    id: "ws_1",
    status: "completed",
    action: { type: "search", query: QUERY, sources: [{ type: "url", url: LISTED }] },
  };
  const start = ANSWER.indexOf("([docs");
  const message = {
    type: "message",
    id: "msg_1",
    role: "assistant",
    status: "completed",
    content: [
      {
        type: "output_text",
        text: ANSWER,
        annotations: [
          {
            type: "url_citation",
            url: CITED,
            title: "BrowserWindow | Example docs",
            start_index: start,
            end_index: ANSWER.indexOf(")", start) + 1,
          },
        ],
      },
    ],
  };
  return [
    { type: "response.created", response: { id: "resp_search", status: "in_progress" } },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...call, status: "in_progress" },
    },
    { type: "response.web_search_call.in_progress", output_index: 0, item_id: "ws_1" },
    { type: "response.web_search_call.searching", output_index: 0, item_id: "ws_1" },
    { type: "response.web_search_call.completed", output_index: 0, item_id: "ws_1" },
    { type: "response.output_item.done", output_index: 0, item: call },
    {
      type: "response.output_item.added",
      output_index: 1,
      item: { ...message, status: "in_progress", content: [] },
    },
    {
      type: "response.output_text.delta",
      output_index: 1,
      item_id: "msg_1",
      content_index: 0,
      delta: ANSWER,
    },
    { type: "response.output_item.done", output_index: 1, item: message },
    {
      type: "response.completed",
      response: {
        id: "resp_search",
        status: "completed",
        output: [call, message],
        usage: { input_tokens: 120, output_tokens: 40 },
      },
    },
  ]
    .map(responseFrame)
    .join("");
}

/** A stand-in gateway's Responses address: the connection's check, then each search as `answer` says. */
async function gateway(answer: () => Search) {
  const requests: Body[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "search-model" }] }));
      return;
    }
    const body = JSON.parse(raw) as Body;
    const transcript = JSON.stringify(body);
    if (transcript.includes("synthetic API connection check")) {
      const answered = transcript.includes('"type":"function_call_output"');
      sendCustomStream(
        res,
        transcript.includes("data:image/png;base64,")
          ? customResponsesText("unknown")
          : answered
            ? customResponsesText("FIRSTMATE_CUSTOM_API_OK")
            : customResponsesCall("firstmate_echo", '{"text":"FIRSTMATE_CUSTOM_API_OK"}'),
      );
      return;
    }
    requests.push(body);
    const kind = answer();
    if (kind === "refuse" || kind === "limit") {
      res.writeHead(kind === "refuse" ? 401 : 429, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({ error: { message: "Invented refusal with a secret-looking word." } }),
      );
      return;
    }
    sendCustomStream(
      res,
      kind === "search" ? searchStream() : customResponsesText("Today is a day."),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, requests };
}

/** A saved Responses connection to the stand-in, with its one model checked, and the search's view of it. */
async function connected(answer: () => Search) {
  const lab = await gateway(answer);
  const world = vault();
  const draft = world.vault.customPrepare({
    ...input(lab.baseUrl, "openai-responses"),
    label: "Team gateway",
    models: [{ id: "search-model", context: 65_536, output: 1024 }],
  });
  await world.vault.customCheck(draft.draftId ?? "", "search-model");
  const account = await world.vault.customSave(draft.draftId ?? "", false);
  const factory = createPiSessionFactory({ agentDir: join(world.paths.userData, "agent") });
  const facts: ConnectionSearchFacts = {
    connections: () => world.vault.customViews(),
    providerOf: (accountId) => world.vault.get(accountId)?.providerId,
    checked: (accountId, modelId) => world.vault.customChecked(accountId, modelId),
    bindAccount: async (accountId) => ({
      backend: "pi",
      accountId,
      runtime: await world.vault.runtimeFor(accountId),
    }),
    pi: factory,
  };
  return { lab, world, account, factory, facts };
}

describe("a search through a custom connection", () => {
  it("sends the hosted web search with the query alone, and reads its pages from the stream", async () => {
    const { lab, account, facts } = await connected(() => "search");
    const saved = { account: account.id, model: "search-model" };
    expect(searchConnections(facts)).toEqual([
      { accountId: account.id, label: "Team gateway", models: ["search-model"] },
    ]);
    const row = connectionSearchRow(facts, () => saved);
    const outcome = await row({ taskId: "task-1" }, QUERY);
    expect(lab.requests).toHaveLength(1);
    const sent = lab.requests[0] ?? {};
    expect(sent).toMatchObject({
      model: "search-model",
      tools: [{ type: "web_search" }],
      tool_choice: "required",
      include: ["web_search_call.action.sources"],
      store: false,
    });
    expect(JSON.stringify(sent.input)).toContain(QUERY);
    expect(JSON.stringify(sent)).not.toContain("task-1");
    expect(outcome.searched).toBe(true);
    expect(outcome.failure).toBeUndefined();
    expect(outcome.sources.map((source) => source.url)).toEqual([CITED, LISTED]);
    expect(outcome.sources[0]?.title).toBe("BrowserWindow | Example docs");
    expect(JSON.stringify(outcome.sources)).not.toContain(WRITTEN);
    expect(outcome).toMatchObject({
      name: "Team gateway",
      accountId: account.id,
      model: { provider: account.providerId, id: "search-model" },
    });
    expect(outcome.usage?.input).toBe(120);
  });

  it("adds the service only when its test search ran the hosted search, and says why otherwise", async () => {
    let next: Search = "answer-only";
    const { account, facts } = await connected(() => next);
    const saved = { account: account.id, model: "search-model" };
    expect(await checkConnectionSearch(facts, saved)).toBe("no-hosted-search");
    next = "refuse";
    expect(await checkConnectionSearch(facts, saved)).toBe("connection-refused");
    next = "limit";
    expect(await checkConnectionSearch(facts, saved)).toBe("connection-limited");
    next = "search";
    expect(await checkConnectionSearch(facts, saved)).toBeUndefined();
    expect(await checkConnectionSearch(facts, { ...saved, model: "not-checked" })).toBe(
      "unchecked",
    );
  });

  it("reads a limited connection as limited for now, and its other refusals in fixed words", async () => {
    let next: Search = "limit";
    const { account, facts } = await connected(() => next);
    const row = connectionSearchRow(facts, () => ({ account: account.id, model: "search-model" }));
    expect(await row({ taskId: "task-1" }, QUERY)).toMatchObject({
      searched: false,
      limited: true,
    });
    next = "refuse";
    const refused = await row({ taskId: "task-1" }, QUERY);
    expect(refused.failure).toBe("the connection's sign-in was refused");
    expect(JSON.stringify(refused)).not.toContain("Invented refusal");
  });

  it("sends nothing once its connection is paused or removed, and says why", async () => {
    const { lab, world, account, facts } = await connected(() => "search");
    const saved = { account: account.id, model: "search-model" };
    const row = connectionSearchRow(facts, () => saved);
    world.vault.setEnabled(account.id, false);
    expect(connectionSearchProblem(facts, saved)).toBe("off");
    expect(await row({ taskId: "task-1" }, QUERY)).toEqual({
      searched: false,
      sources: [],
      failure: "its connection is paused in Settings",
    });
    expect(searchConnections(facts)).toEqual([]);
    await world.vault.remove(account.id);
    expect(connectionSearchProblem(facts, saved)).toBe("removed");
    expect((await row({ taskId: "task-1" }, QUERY)).failure).toBe(
      "its connection was removed from Settings",
    );
    expect(lab.requests).toEqual([]);
  });

  it("leaves every other caller's change to the connection's requests out, as before", async () => {
    const { lab, world, account, factory } = await connected(() => "answer-only");
    // A plain session on the connection whose runtime adds the hosted tool through an unmarked hook.
    const base = await world.vault.runtimeFor(account.id);
    const added: ModelRuntime = new Proxy(base, {
      get(target, property) {
        if (property !== "streamSimple") return Reflect.get(target, property, target);
        return (model: never, context: never, options?: Record<string, unknown>) =>
          target.streamSimple(model, context, {
            ...options,
            onPayload: async (body: unknown) => ({
              ...(body as Record<string, unknown>),
              tools: [{ type: "web_search" }],
              tool_choice: "required",
            }),
          });
      },
    });
    const session = await factory.open({
      machine: LOCAL_MACHINE_ID,
      owner: "synthetic-session",
      cwd: "/",
      binding: { backend: "pi", accountId: account.id, runtime: added },
      model: { provider: account.providerId, id: "search-model" },
      thinking: { level: "off" },
      instructions: { base: "Synthetic session instruction" },
      builtins: "none",
      tools: [],
      shape: { turns: "one" },
    });
    try {
      await session.prompt("Synthetic work");
    } finally {
      session.dispose();
    }
    expect(lab.requests).toHaveLength(1);
    expect(lab.requests[0]?.tools).toBeUndefined();
    expect(lab.requests[0]?.tool_choice).toBeUndefined();
  });
});
