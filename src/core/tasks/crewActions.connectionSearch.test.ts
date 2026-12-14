import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connectionSearchName } from "@shared/webSearch";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { webSearchAnswer } from "../pi/codexSearch";
import type { TaskRecord } from "../storage/taskRecords";
import { CrewActions } from "./crewActions";

// A search through a connection the person added (docs/web-search.md, "A
// service through your connection") names that connection in its answer, so
// the line that shows the search names it too, whatever the person called it.

type Line = Record<string, unknown>;

const WORKTREE = "/work/connection-search";
const T0 = Date.parse("2026-12-14T10:00:00.000Z");
const iso = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const jsonl = (lines: Line[]) => `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;

const call = (seconds: number, query: string): Line => ({
  type: "message",
  timestamp: iso(seconds),
  message: {
    role: "assistant",
    content: [{ type: "toolCall", id: `c${seconds}`, name: "web_search", arguments: { query } }],
  },
});
const answer = (seconds: number, id: string, text: string): Line => ({
  type: "message",
  timestamp: iso(seconds),
  message: {
    role: "toolResult",
    toolCallId: id,
    toolName: "web_search",
    content: [{ type: "text", text }],
  },
});

it("names the connection a search went through, its marks dropped", () => {
  const root = scratchDir("infinitary-connection-search-actions-");
  const dir = join(root, "t1", "sessions");
  mkdirSync(dir, { recursive: true });
  const reader = new CrewActions({
    recordDirOf: () => dir,
    appTools: new Set(["report", "note_progress", "emit_card"]),
  });
  const pages = {
    searched: true,
    sources: [{ title: "Synthetic page", url: "https://docs.example.org/page", excerpt: "" }],
  };
  const name = connectionSearchName('Team "search": gateway');
  expect(name).toBe("Team search gateway");
  writeFileSync(
    join(dir, "2026-12-14T10-00-00-000Z_pi.jsonl"),
    jsonl([
      { type: "session", version: 3, id: "pi-1", timestamp: iso(0), cwd: WORKTREE },
      call(1, "electron showInactive"),
      answer(2, "c1", webSearchAnswer("electron showInactive", pages, T0, name).text),
      call(3, "macOS focus"),
      answer(
        4,
        "c3",
        webSearchAnswer("macOS focus", { searched: true, sources: [] }, T0, name).text,
      ),
    ]),
  );
  expect(reader.of({ id: "t1", worktreeDir: WORKTREE } as TaskRecord).map((a) => a.text)).toEqual([
    'Searched the web with Team search gateway for "electron showInactive"',
    'Searched the web with Team search gateway for "macOS focus"',
  ]);
});
