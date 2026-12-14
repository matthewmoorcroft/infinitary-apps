import { describe, expect, it } from "vitest";
import { searchPayload } from "./codexSearch";
import { hostedSearchBody } from "./customApiPi";
import { hostedToolRuntime, isHostedToolHook } from "./hostedToolSession";
import type { ModelRuntime } from "./types";

// A custom connection's guarded stream keeps a caller's change to a request
// only when all it adds is the hosted `web_search` tool that OpenAI's
// Responses API documents (docs/web-search.md, "A service through your
// connection"), and only for a hosted-tool session's hooks.

const NO_TOOLS = { messages: [{ role: "user", content: "query", timestamp: 0 }] } as never;

/** A Responses request as the connection's policy left it. */
const POLICED = {
  model: "search-model",
  stream: true,
  input: [{ role: "user", content: [{ type: "input_text", text: "query" }] }],
  max_output_tokens: 1024,
  store: false,
};

const responses = { protocol: "openai-responses" as const, context: NO_TOOLS };

describe("the hosted web search a caller adds to a connection's request", () => {
  it("is kept when it is all the caller added, as the only tool, with nothing stored", () => {
    expect(hostedSearchBody(responses, POLICED, searchPayload(POLICED))).toEqual({
      ...POLICED,
      tools: [{ type: "web_search" }],
      tool_choice: "required",
      include: ["web_search_call.action.sources"],
      store: false,
    });
  });

  it("is dropped on any other protocol, and in a session with tools of its own", () => {
    for (const protocol of ["openai-completions", "anthropic-messages"] as const)
      expect(
        hostedSearchBody({ protocol, context: NO_TOOLS }, POLICED, searchPayload(POLICED)),
      ).toBeUndefined();
    const working = {
      ...POLICED,
      tools: [{ type: "function", name: "session_echo", parameters: {} }],
    };
    expect(hostedSearchBody(responses, working, searchPayload(working))).toBeUndefined();
  });

  it("is dropped when the caller changed anything else, or asked for more", () => {
    const search = searchPayload(POLICED) as Record<string, unknown>;
    for (const changed of [
      { ...search, max_output_tokens: 99_999 },
      { ...search, model: "another-model" },
      { ...search, service_tier: "priority" },
      { ...search, previous_response_id: "resp_1" },
      { ...search, tools: [{ type: "web_search" }, { type: "code_interpreter" }] },
      { ...search, tools: [{ type: "web_search", user_location: { type: "approximate" } }] },
      { ...search, tool_choice: "none" },
      { ...search, store: true },
      { ...search, include: ["reasoning.encrypted_content"] },
      { ...POLICED, service_tier: "priority" },
      "not a request",
      undefined,
    ])
      expect(
        hostedSearchBody(responses, POLICED, changed),
        JSON.stringify(changed),
      ).toBeUndefined();
  });
});

describe("a hosted-tool session's request hook", () => {
  it("carries the mark a connection's stream reads, and no other hook does", () => {
    let seen: unknown;
    const runtime = {
      streamSimple: (_model: unknown, _context: unknown, options: { onPayload?: unknown }) => {
        seen = options.onPayload;
        return { result: async () => ({}) };
      },
    } as unknown as ModelRuntime;
    const capture = { read: () => {}, messages: [], replies: [] };
    hostedToolRuntime(runtime, capture, searchPayload).streamSimple({} as never, NO_TOOLS, {
      onPayload: async () => undefined,
    } as never);
    expect(isHostedToolHook(seen)).toBe(true);
    expect(isHostedToolHook(async () => undefined)).toBe(false);
    expect(isHostedToolHook(undefined)).toBe(false);
  });
});
