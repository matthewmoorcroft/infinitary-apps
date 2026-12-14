import { webSearchView, webSearchViewSchema } from "@shared/webSearch";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// The search service through a custom connection (`web-search-connection.md`):
// a view with the added services but not this change reads the list's row ids
// and what may be added as closed sets, so it gets the list without that
// service, and still sees every other row.

/** The list as a view with `web-search-services` but not this change reads it. */
const olderWebSearch = z.strictObject({
  rows: z.array(
    z.strictObject({
      id: z.enum(["codex", "claude", "brave", "exa-key", "exa"]),
      allowed: z.boolean(),
      refused: z.literal(true).optional(),
    }),
  ),
  addable: z.array(z.enum(["brave", "exa-key"])).optional(),
});

const OFFERED = [{ accountId: "acct-1", label: "Team gateway", models: ["search-model"] }];

async function setup() {
  const added = webSearchView({ added: ["brave", "connection"] }, () => false, {
    refused: () => false,
    canKeep: true,
    connection: { saved: { label: "Team gateway", model: "search-model" }, offered: OFFERED },
  });
  const addable = webSearchView({ added: ["brave"] }, () => false, {
    refused: () => false,
    canKeep: true,
    connection: { offered: OFFERED },
  });
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:settings:web-search:get") return added;
      if (channel === "inf:settings:web-search:remove") return addable;
      if (channel === "inf:settings:web-search:add") return { added: true, view: added };
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  return { grant: await at.join(), added, addable };
}

it("lists a view without the change the Web search list without the service through a connection", async () => {
  const { grant, added, addable } = await setup();
  expect(added.rows.map((row) => row.id)).toEqual(["brave", "connection", "exa"]);
  expect(addable).toMatchObject({ addable: ["exa-key", "connection"], connections: OFFERED });
  const older = await connectClient(grant, { changes: ["web-search-services"] });
  const current = await connectClient(grant, {
    changes: ["web-search-services", "web-search-connection"],
  });
  const read = await older.invoke("inf:settings:web-search:get", []);
  expect(olderWebSearch.safeParse(read).success).toBe(true);
  expect(read).toEqual({
    rows: [
      { id: "brave", allowed: true },
      { id: "exa", allowed: true },
    ],
    addable: ["exa-key"],
  });
  const removed = await older.invoke("inf:settings:web-search:remove", ["brave"]);
  expect(olderWebSearch.safeParse(removed).success).toBe(true);
  expect(removed).toMatchObject({ addable: ["exa-key"] });
  const keyed = (await older.invoke("inf:settings:web-search:add", ["exa-key", "invented"])) as {
    view: unknown;
  };
  expect(olderWebSearch.safeParse(keyed.view).success).toBe(true);
  expect(
    webSearchViewSchema.parse(await current.invoke("inf:settings:web-search:get", [])),
  ).toEqual(added);
  await older.close();
  await current.close();
});
