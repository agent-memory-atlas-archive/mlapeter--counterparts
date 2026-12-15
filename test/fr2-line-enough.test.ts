/**
 * FR2 part A (2026-12-15): beside each rating, an optional yes/no that the
 * footnote's line alone was enough, without opening it (`lineEnough`). Stored
 * on the `recall.rated` row's rating; a row from before it, or a rating sent
 * without it, reads unknown; `probe-oq4` reports it by lane. Instrumentation
 * only: nothing acts on it.
 *
 * Hermetic: every store is a fresh temp dir, removed after; an unnamed store
 * refuses (`COUNTERPARTS_REQUIRE_EXPLICIT_DIR=1`).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RECALL_RATED_EVENT } from "../src/core/counterpart.js";
import type { Counterpart } from "../src/core/counterpart.js";
import { freshGateState, loadGateState, readLineEnough, saveGateState } from "../src/core/recall/index.js";
import type { GateState } from "../src/core/recall/index.js";
import { lineEnoughOf, mergeRatings, probeRatings, renderRatings } from "../src/core/recall/probe.js";
import type { ProbeRow, RatingReport } from "../src/core/recall/probe.js";
import { openServer } from "../src/adapters/mcp/index.js";
import type { McpServer } from "../src/adapters/mcp/index.js";
import { TOOLS } from "../src/adapters/mcp/tools.js";
import { probeCommand } from "../src/adapters/cli/commands-readings.js";

const ENV = "COUNTERPARTS_DATA_DIR";
const EXPLICIT = "COUNTERPARTS_REQUIRE_EXPLICIT_DIR";
const SESSION = "sess_fr2_1";
let dir: string;
let priorEnv: string | undefined;
let priorExplicit: string | undefined;
const open: { close(): void }[] = [];

beforeEach(() => {
  priorEnv = process.env[ENV];
  priorExplicit = process.env[EXPLICIT];
  dir = mkdtempSync(join(tmpdir(), "counterparts-fr2-"));
  process.env[ENV] = dir;
  process.env[EXPLICIT] = "1";
});

afterEach(() => {
  for (const c of open.splice(0)) {
    try {
      c.close();
    } catch {
      /* already closed */
    }
  }
  if (priorEnv === undefined) delete process.env[ENV];
  else process.env[ENV] = priorEnv;
  if (priorExplicit === undefined) delete process.env[EXPLICIT];
  else process.env[EXPLICIT] = priorExplicit;
  rmSync(dir, { recursive: true, force: true });
});

function server(): McpServer {
  const s = openServer({ dir, session: SESSION, scope: "/scope/fr2" });
  open.push(s.counterpart);
  return s;
}

function seeded(c: Counterpart, n: number): string[] {
  c.store.advanceClock("2026-12-14");
  const ids = Array.from({ length: n }, (_, i) =>
    c.store.put({
      type: "memory",
      kind: "fact",
      title: `Footnote line ${String(i)}: the pear tree by the gate`,
      body: `Footnote line ${String(i)}, in more words.`,
      salience: { novelty: null, relevance: 0.6, emotional: 0.4, predictive: 0.5 },
    }),
  );
  c.store.advanceClock("2026-12-15");
  return ids;
}

/** Record footnote showings to the session on `turn`, as recall's own save would. */
function footnoted(c: Counterpart, turn: number, ids: readonly string[]): void {
  const prior = loadGateState(c.store, SESSION).state;
  const surfaced: GateState["surfaced"] = { ...prior.surfaced };
  for (const id of ids) surfaced[id] = { turn, tier: "footnoted", trains: true };
  saveGateState(c.store, { ...freshGateState(SESSION), ...prior, turn, lastDay: c.store.livedDay(), surfaced }, 200);
}

function ratedRows(c: Counterpart): Record<string, unknown>[] {
  return c.store.eventLog({ name: RECALL_RATED_EVENT, limit: 50 }).map((r) => JSON.parse(r.payload ?? "{}") as Record<string, unknown>);
}

function row(name: string, payload: Record<string, unknown>): ProbeRow {
  return { name, day: 1, payload: JSON.stringify(payload) };
}

describe("lineEnough through session_end (the real door)", () => {
  test("stored when sent, left out when not or unreadable; the score always counts; probe-oq4 reports it by lane", async () => {
    const s = server();
    const [a, b, c, d, e] = seeded(s.counterpart, 5) as [string, string, string, string, string];
    footnoted(s.counterpart, 1, [a, b, c, d, e]);
    const out = (
      await s.call("session_end", {
        session: SESSION,
        memories: [],
        rated: [
          { id: a, score: 3, lineEnough: true },
          { id: b, score: 2, lineEnough: false },
          { id: c, score: 1 },
          { id: d, score: 2, lineEnough: "maybe" },
          { id: e, score: 0, lineEnough: "yes" },
        ],
      })
    ).structuredContent;
    expect((out["rated"] as Record<string, unknown>)["rated"]).toBe(5);
    expect((out["rated"] as Record<string, unknown>)["refused"]).toBeUndefined();
    const rows = ratedRows(s.counterpart);
    expect(rows.length).toBe(1);
    expect(rows[0]?.["ratings"]).toEqual([
      { id: a, score: 3, lane: "footnotes", drewOn: false, lineEnough: true },
      { id: b, score: 2, lane: "footnotes", drewOn: false, lineEnough: false },
      { id: c, score: 1, lane: "footnotes", drewOn: false },
      { id: d, score: 2, lane: "footnotes", drewOn: false },
      { id: e, score: 0, lane: "footnotes", drewOn: false, lineEnough: true },
    ]);
    s.counterpart.close();
    open.splice(0);
    const lines: string[] = [];
    expect(probeCommand(dir, { out: (l) => lines.push(l), err: () => {} }, true)).toBe(0);
    // The lane row's last column: yes/no/unknown.
    expect(lines.some((l) => /^total\s+footnotes\s+5\s+5\s+100\.0%.*\s2\/1\/2$/.test(l))).toBe(true);
    expect(lines).toContain("line alone enough, footnotes: yes 2 (by score 0/1/2/3 1/0/0/1), no 1 (0/0/1/0), unknown 2");
  });

  test("the item schema offers it, in a few words", () => {
    const spec = TOOLS.find((t) => t.name === "session_end");
    const rated = (spec?.inputSchema as { properties: Record<string, { items?: { properties?: Record<string, { type?: string; description?: string }> } }> }).properties["rated"];
    const le = rated?.items?.properties?.["lineEnough"];
    expect(le?.type).toBe("boolean");
    expect((le?.description ?? "").length).toBeLessThan(80);
  });
});

describe("lineEnough in the readers", () => {
  test("readLineEnough: booleans and yes/no words; anything else unknown", () => {
    expect([true, false, "Yes", " no ", "true", "FALSE", "maybe", 1, null, undefined].map(readLineEnough)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  test("an old row reads unknown; a session's last rating of a memory decides", () => {
    const r = probeRatings([
      row("recall.decision", { session: "s1", date: "2026-12-15", turn: 1, footnotes: [{ id: "m1" }, { id: "m2" }, { id: "m3", via: "link" }] }),
      // A row from before FR2: no lineEnough anywhere.
      row("recall.rated", { session: "s1", date: "2026-12-15", ratings: [{ id: "m1", score: 2, lane: "footnotes", drewOn: false }] }),
      row("recall.rated", {
        session: "s1",
        date: "2026-12-15",
        ratings: [
          { id: "m2", score: 3, lane: "footnotes", drewOn: false, lineEnough: false },
          { id: "m3", score: 1, lane: "pointers", drewOn: false, lineEnough: true },
        ],
      }),
      // m2 re-rated later without the field: its last rating says unknown.
      row("recall.rated", { session: "s1", date: "2026-12-15", ratings: [{ id: "m2", score: 3, lane: "footnotes", drewOn: false }] }),
    ]);
    expect(lineEnoughOf(r.totals.footnotes)).toEqual({ yes: 0, no: 0, unknown: 2 });
    expect(lineEnoughOf(r.totals.pointers)).toEqual({ yes: 1, no: 0, unknown: 0 });
    expect(r.totals.pointers.lineEnough.yes).toEqual([0, 1, 0, 0]);
  });

  test("a day rolled before FR2 (no lineEnough in its lane stats) merges as unknown, and nothing breaks", () => {
    const fresh = probeRatings([
      row("recall.decision", { session: "s2", date: "2026-12-15", turn: 1, footnotes: [{ id: "m1" }] }),
      row("recall.rated", { session: "s2", date: "2026-12-15", ratings: [{ id: "m1", score: 2, lane: "footnotes", drewOn: false, lineEnough: true }] }),
    ]);
    // The stored shape of an older rolled day: the same report, every lane without `lineEnough`.
    const old = JSON.parse(
      JSON.stringify(
        probeRatings([
          row("recall.decision", { session: "s1", date: "2026-11-01", turn: 1, footnotes: [{ id: "m9" }] }),
          row("recall.rated", { session: "s1", date: "2026-11-01", ratings: [{ id: "m9", score: 1, lane: "footnotes", drewOn: false }] }),
        ]),
        (k, v: unknown) => (k === "lineEnough" ? undefined : v),
      ),
    ) as RatingReport;
    expect(JSON.stringify(old)).not.toContain("lineEnough");
    expect(lineEnoughOf(old.totals.footnotes)).toEqual({ yes: 0, no: 0, unknown: 1 });
    const merged = mergeRatings([old, fresh]);
    expect(merged.totals.footnotes.rated).toBe(2);
    expect(merged.totals.footnotes.lineEnough).toEqual({ yes: [0, 0, 1, 0], no: [0, 0, 0, 0] });
    expect(lineEnoughOf(merged.totals.footnotes)).toEqual({ yes: 1, no: 0, unknown: 1 });
    const text = renderRatings(merged).join("\n");
    expect(text).toContain("line y/n/?");
    expect(text).toContain("line alone enough, footnotes: yes 1 (by score 0/1/2/3 0/0/1/0), no 0 (0/0/0/0), unknown 1");
    // Old-only: no line-alone line at all, and the column reads all unknown.
    const oldText = renderRatings(mergeRatings([old])).join("\n");
    expect(oldText).not.toContain("line alone enough");
    expect(oldText).toMatch(/total\s+footnotes\s+1\s+1\s+100\.0%.*\s0\/0\/1/);
  });
});
