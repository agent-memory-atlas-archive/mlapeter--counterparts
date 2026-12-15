/**
 * OM27-A (2026-12-15, from the weak-writer review's P4 and P3(a)): three cheap
 * fixes, each through its real door.
 *
 *   P4(i).   A yearless day or month asked forward ("the conference starting
 *            January 20" asked in December) is the coming one when nearer.
 *   P4(ii).  A stated window that holds nothing, with nothing before it and
 *            every match after it, says so and shows the best few after it.
 *   P4(iii). An event anchor dated to a month is the whole month, not its 1st.
 *   P3(a).   A chapter title is a line: one past `CHAPTER_TITLE_LINE_CHARS`
 *            keeps its first clause, and the whole of it heads the text.
 *
 * Hermetic: every test makes its own temp store and removes it.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { McpServer } from "../src/adapters/mcp/index.js";
import type { ToolResult } from "../src/adapters/mcp/index.js";
import { Counterpart } from "../src/core/counterpart.js";
import { readTimeAsk } from "../src/core/recall/index.js";
import { findable } from "./store-fixture.js";

const ZONE = "America/Denver";
/** 2026-12-15, 12:00 local. */
const NOW = Date.parse("2026-12-15T19:00:00Z");
const SESSION = "bbbbbbbb-1111-2222-3333-444444444444";

let dir: string;
const open: Counterpart[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "counterparts-om27a-"));
});

afterEach(() => {
  for (const c of open.splice(0)) {
    try {
      c.close();
    } catch {
      /* already closed */
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

function brain(now = NOW): Counterpart {
  const c = Counterpart.open({ dir: join(dir, "store"), now: () => now, timeZone: ZONE });
  findable(c.store);
  open.push(c);
  return c;
}

const FILLER = [
  "Ran the morning loop around the reservoir before breakfast.",
  "The tax filing deadline moved to October this year.",
  "The garage door opener needs a new battery soon.",
  "The neighbour's cat sits on the fence every evening.",
  "The library closes early on Sundays now.",
];

function seed(c: Counterpart): void {
  for (const body of FILLER) c.store.put({ type: "memory", kind: "fact", body });
}

function server(c: Counterpart, now = NOW): McpServer {
  return new McpServer({ counterpart: c, session: SESSION, scope: "/scope/one", registryDir: join(dir, "store"), now: () => now });
}

async function facts(s: McpServer, question: string): Promise<{ answer: string; ids: string[] }> {
  const r: ToolResult = await s.call("recall", { question, mode: "facts" });
  const b = r.structuredContent;
  return { answer: String(b["answer"]), ids: (b["ids"] as string[] | undefined) ?? [] };
}

const timeLine = (answer: string): string => answer.split("\n").find((l) => l.startsWith("time:")) ?? "";

const at = (day: string, zone = ZONE): { now: number; zone: string } => ({ now: Date.parse(`${day}T19:00:00Z`), zone });
const said = (q: string, day: string): string | null => {
  const t = readTimeAsk(q, at(day));
  return t?.said == null ? null : `${t.said.from}..${t.said.to}`;
};

describe("P4(i). a yearless day or month asked forward is the coming one when nearer", () => {
  test("the parser: forward words move it ahead, past or plain questions keep yearFor's", () => {
    // In December, January is next month.
    expect(said("the conference starting January 20, what is it about?", "2026-12-15")).toBe("2027-01-20..2027-01-20");
    expect(said("what's planned for 1/8?", "2026-12-15")).toBe("2027-01-08..2027-01-08");
    expect(said("what's coming up in January?", "2026-12-15")).toBe("2027-01-01..2027-01-31");
    expect(said("what's coming up in early January?", "2026-12-15")).toBe("2027-01-01..2027-01-10");
    // A month not yet begun (Bl092's shape): this year's, not last year's.
    expect(said("the workshop starting September 15", "2024-08-02")).toBe("2024-09-15..2024-09-15");
    // Guards: a past question, a plain one, and a forward one whose past reading is nearer.
    expect(said("what did we decide about the trip on January 8?", "2026-12-15")).toBe("2026-01-08..2026-01-08");
    expect(said("what happened in January?", "2026-12-15")).toBe("2026-01-01..2026-01-31");
    expect(said("on 5 December", "2026-11-10")).toBe("2025-12-05..2025-12-05");
    expect(said("planned for January 20", "2026-03-15")).toBe("2026-01-20..2026-01-20");
    // A bound keeps its own rule ("since" the one begun).
    expect(said("what's coming since January?", "2026-12-15")).toBe("2026-01-01..2026-12-15");
  });

  test("through the tool: \"the zqconference starting January 20\" asked in December finds the coming one", async () => {
    const c = brain();
    seed(c);
    const coming = c.store.put({ type: "memory", kind: "fact", body: "Zqconference on zqrobotics, starting 2027-01-20 in Denver.", occurredOn: "2027-01-20" });
    c.store.put({ type: "memory", kind: "fact", body: "Zqconference on zqgardening, 2026-01-20, went well.", occurredOn: "2026-01-20" });
    const got = await facts(server(c), "What is the zqconference starting January 20 about?");
    expect(timeLine(got.answer)).toContain("January 20 → 2027-01-20");
    expect(got.ids[0]).toBe(coming);
  });
});

describe("P4(iii). an event anchor dated to a month is the whole month", () => {
  test("through the tool: \"around the zqmove\" (dated 2026-05) keeps a match from 05-20 and leaves out one from August", async () => {
    const c = brain();
    seed(c);
    const move = c.store.put({ type: "memory", kind: "fact", body: "The zqmove to Boulder.", occurredOn: "2026-05" });
    const inside = c.store.put({ type: "memory", kind: "fact", body: "Got a green zqcouch for the new place.", occurredOn: "2026-05-20" });
    const later = c.store.put({ type: "memory", kind: "fact", body: "Got a zqcouch cover in the sale.", occurredOn: "2026-08-10" });
    const got = await facts(server(c), "Which zqcouch did I get around the zqmove?");
    expect(timeLine(got.answer)).toContain(`→ 2026-05 (${move}), window 04-29..06-02`);
    expect(got.ids).toContain(inside);
    expect(got.ids).not.toContain(later);
  });

  test("guard: an anchor dated to a day keeps its day, give or take the stretch", async () => {
    const c = brain();
    seed(c);
    const move = c.store.put({ type: "memory", kind: "fact", body: "The zqmove to Boulder.", occurredOn: "2026-05-10" });
    c.store.put({ type: "memory", kind: "fact", body: "Got a green zqcouch for the new place.", occurredOn: "2026-05-20" });
    const got = await facts(server(c), "Which zqcouch did I get around the zqmove?");
    expect(timeLine(got.answer)).toContain(`→ 05-10 (${move}), window 05-08..05-12`);
  });
});
