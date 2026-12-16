/**
 * WK3 (2026-12-15): THE WORKER'S TRANSCRIPT REFRESH, THROUGH `runOnce`.
 *
 * Since 0.4.8 the spans source made every span's text into a turn (secrets
 * redaction included) on every listing, ~4.8 s a run on the author's store,
 * inside the 3 s budget: the deadline passed before the first read, so the
 * index stayed empty (`read 0`, `pending` never falling) while every worker
 * run paid for it. The listing now does no text work; the text is made when
 * the index reads that session.
 *
 * Pinned here: the listing touches no span's text; a worker run on a temp
 * store fills the index and leaves nothing waiting; a struck span's words
 * leave the index on the next run.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runOnce } from "../src/adapters/claude-code/bin/runner.js";
import { Counterpart } from "../src/core/counterpart.js";
import { strikeSpans } from "../src/core/remember/owner-strike-seam.js";
import type { Span, SpanBuffer } from "../src/core/remember/spans.js";
import { spanTranscripts } from "../src/core/transcripts/spans-source.js";
import { OUR_MARKERS } from "../src/core/transcripts/strip.js";
import { openTranscriptIndex, transcriptIndexPath } from "../src/core/transcripts/search.js";

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "counterparts-wk3-")));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the spans source lists without making turns", () => {
  test("sessions() reads no span's text; turns() reads it, once", () => {
    let reads = 0;
    const span = (session: string, from: number, kind: "conversation" | "assistant", words: string): Span => {
      const s = { hash: `${session}-${String(from)}-${kind}`, session, scope: "/w/a", kind, at: 1_000 + from, day: 0, from, to: from + 1 } as Span;
      Object.defineProperty(s, "text", { enumerable: true, get: () => ((reads += 1), words) });
      return s;
    };
    const spans = [span("s1", 0, "conversation", "Book the ferry for the 14th"), span("s1", 0, "assistant", "Booked it"), span("s2", 0, "conversation", "Water the ferns")];
    const buffer = {
      scopes: () => ["/w/a"],
      spans: () => spans.filter((s) => s.kind === "conversation"),
      claimedSpans: () => [],
      assistantSpans: () => spans.filter((s) => s.kind === "assistant"),
    } as unknown as SpanBuffer;
    const src = spanTranscripts(buffer);
    const listed = src.sessions();
    expect(listed.map((s) => s.session).sort()).toEqual(["s1", "s2"]);
    expect(listed.find((s) => s.session === "s1")).toMatchObject({ firstAt: 1_000, lastAt: 1_000, turns: 2, folder: "/w/a" });
    expect(src.session("s2")?.mark).toBeDefined();
    expect(reads).toBe(0);
    expect(src.turns("s1").map((t) => t.text)).toEqual(["Book the ferry for the 14th", "Booked it"]);
    expect(reads).toBeGreaterThan(0);
  });

  test("a session two scopes hold goes to the first scope with log text, not one holding only our markers", () => {
    const mk = (scope: string, from: number, words: string): Span =>
      ({ hash: `${scope}-${String(from)}`, session: "both", scope, kind: "conversation", text: words, at: 1_000 + from, day: 0, from, to: from + 1 }) as Span;
    const by: Record<string, Span[]> = { "/w/a": [mk("/w/a", 0, `${OUR_MARKERS[0]} injected`)], "/w/b": [mk("/w/b", 1, "Prune the quince in March")] };
    const buffer = {
      scopes: () => ["/w/a", "/w/b"],
      spans: (scope: string) => by[scope] ?? [],
      claimedSpans: () => [],
      assistantSpans: () => [],
    } as unknown as SpanBuffer;
    const src = spanTranscripts(buffer);
    expect(src.session("both")?.folder).toBe("/w/b");
    expect(src.turns("both").map((t) => t.text)).toEqual(["Prune the quince in March"]);
    // Neither scope with text: not listed at all, as before.
    by["/w/b"] = [mk("/w/b", 1, `${OUR_MARKERS[0]} again`)];
    expect(spanTranscripts(buffer).session("both")).toBeUndefined();
  });
});

describe("a worker run brings the index up to date", () => {
  test("first run reads every session and leaves none waiting; a struck span leaves on the next run", async () => {
    const dir = join(root, "store");
    const folder = join(root, "work");
    mkdirSync(folder, { recursive: true });
    const KEY = "sk-ant-api03-" + "A".repeat(92);
    const filler = "the relief valve and the reservoir loop were checked again ".repeat(200);
    const cp = Counterpart.open({ dir });
    try {
      for (let i = 0; i < 30; i += 1) {
        cp.spans.capture({
          session: `sess-${String(i).padStart(2, "0")}`,
          scope: folder,
          turns: [
            { role: "user", text: i === 7 ? "The heliotrope passcode is in the drawer." : `Question ${String(i)} about the loop` },
            { role: "assistant", text: `Answer ${String(i)}: ${filler}` },
          ],
        });
      }
      // A secret-shaped span, typed and answered: it never reaches the index as itself.
      cp.spans.capture({
        session: "sess-secret",
        scope: folder,
        turns: [
          { role: "user", text: `The zinnia deploy key is ${KEY}` },
          { role: "assistant", text: `Stored the zinnia key ${KEY} in the vault.` },
        ],
      });
    } finally {
      cp.close();
    }
    const rows: Record<string, unknown>[] = [];
    const run = async (): Promise<void> => {
      await runOnce({
        config: { dataDir: dir },
        embedder: null,
        transcripts: {},
        onEvent: (name, data) => {
          if (name === "runner.transcripts") rows.push(data);
        },
      });
    };
    const hits = (word: string): number => {
      const o = openTranscriptIndex(transcriptIndexPath(dir));
      if (!o.ok) throw new Error(o.reason);
      try {
        return o.index.search(word, () => true).hits.length;
      } finally {
        o.index.close();
      }
    };

    await run();
    expect(rows[0]).toMatchObject({ pending: 0, busy: false });
    expect(Number(rows[0]!["read"])).toBe(31);
    expect(Number(rows[0]!["added"])).toBeGreaterThan(30);
    expect(hits("heliotrope")).toBe(1);
    // The secret: redacted in every stored row and in what a search returns.
    const raw = new Database(transcriptIndexPath(dir), { readonly: true });
    try {
      expect(raw.query("SELECT COUNT(*) AS n FROM turns WHERE text LIKE '%sk-ant-%' OR text LIKE '%AAAAAAAAAAAA%'").get()).toEqual({ n: 0 });
      expect((raw.query("SELECT COUNT(*) AS n FROM turns WHERE session = 'sess-secret'").get() as { n: number }).n).toBe(2);
    } finally {
      raw.close();
    }
    const o = openTranscriptIndex(transcriptIndexPath(dir));
    if (!o.ok) throw new Error(o.reason);
    try {
      const found = o.index.search("zinnia", () => true).hits;
      expect(found.length).toBe(2);
      for (const h of found) expect(JSON.stringify(h)).not.toContain("sk-ant-");
    } finally {
      o.index.close();
    }

    // Nothing new: nothing read, nothing waiting.
    await run();
    expect(rows[1]).toMatchObject({ read: 0, pending: 0 });

    // The owner strikes the span: its words leave on the next run.
    const c = Counterpart.open({ dir });
    try {
      const doomed = c.spans.spans(folder).find((s) => s.text.includes("heliotrope"))!;
      strikeSpans(c.spans, { scope: folder, hashes: [doomed.hash] });
    } finally {
      c.close();
    }
    await run();
    expect(hits("heliotrope")).toBe(0);
    expect(hits("reservoir")).toBeGreaterThan(0);
  });
});
