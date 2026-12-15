/**
 * MW1a (2026-12-15): A FEELING SAYS HOW STRONGLY, AND THE LATEST RECORDING WINS.
 *
 * Since 0.3.10 a feeling's strength could be left out, and since 0.4.0 the
 * published string form had no way to say it: writers' feelings sat at the
 * default, under the core's fast lane, and "felt" stopped separating from
 * "very felt" (the MW1 investigation, §1-§3). Here, through the real doors:
 *
 *   1. `"self: moved (strong) — …"` is about 0.7, the word kept;
 *   2. `"self: moved 0.8 — …"` is 0.8, not dropped;
 *   3. remembered strong, back two lived days later, a night: the fast lane;
 *   4. a later feeling-now at 0.2 on a memory scored 0.8: its intensity falls,
 *      and it is no longer strongly felt (the lived variant keeps its rule);
 *   5. the published schemas still have no object form;
 *   and the other doors: session_end (one hint a call), the HTTP door hosted
 *   serves, a feeling-now's level, a reflection's.
 *
 * Hermetic: a fresh temp directory per test, removed after.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CLAUDE_AI_HOST, DESKTOP_HOST } from "../src/adapters/hosts.js";
import { openServer, toolDefinitions } from "../src/adapters/mcp/index.js";
import type { McpServer } from "../src/adapters/mcp/index.js";
import { LEVEL_HINT } from "../src/adapters/mcp/server-args.js";
import { serveHttp } from "../src/adapters/remote/http.js";
import { recordSession } from "../src/adapters/sessions.js";
import { Counterpart } from "../src/core/counterpart.js";
import { FEELINGS_WHEEL } from "../src/core/feelings-wheel.js";
import { TUNABLES as PHYSICS, coreFeeling, emotionalIntensity } from "../src/core/physics/index.js";
import { feelingIsStrong, stronglyFelt } from "../src/core/sleep/consolidate.js";
import { runCycle } from "../src/core/sleep/index.js";
import { FEELING_LEVELS, defaultStrength, levelStrength } from "../src/core/store/index.js";
import { withTwoLanes } from "./two-lanes-fixture.js";

let dir: string;
const closers: (() => unknown)[] = [];
let dateN = 0;

beforeEach(() => {
  dateN = 0;
  dir = realpathSync(mkdtempSync(join(tmpdir(), "counterparts-mw1-")));
});

afterEach(async () => {
  for (const c of closers.splice(0).reverse()) {
    try {
      await c();
    } catch {
      /* already closed */
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

const SESSION = "s-mw1";
const SCOPE = "/proj-mw1";

function date(n: number): string {
  return new Date(Date.UTC(2026, 8, 1) + n * 86_400_000).toISOString().slice(0, 10);
}
const clock = (): number => Date.UTC(2026, 8, 1) + dateN * 86_400_000 + 3_600_000;

function server(): McpServer {
  recordSession(dir, { sessionId: SESSION, scope: SCOPE, phase: "start" });
  const s = openServer({ dir, session: SESSION, scope: SCOPE, storeNow: clock });
  closers.push(() => s.counterpart.close());
  return s;
}

const payload = (r: { structuredContent?: unknown }): Record<string, unknown> => (r.structuredContent ?? {}) as Record<string, unknown>;

async function remember(s: McpServer, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = payload(await s.call("remember", { session: SESSION, ...args }));
  expect(r["stored"]).toBe(true);
  return r;
}

describe("MW1a: a feeling's level, through remember", () => {
  test('1. "self: moved (strong) — …" is about 0.7 and the word is moved', async () => {
    const s = server();
    const r = await remember(s, { text: "The owner thanked me for staying with the hard part.", feelings: ["self: moved (strong) — they said it plainly"] });
    const [f] = s.counterpart.store.feelingsFor(r["id"] as string);
    expect(f).toMatchObject({ whose: "self", emotion: "moved", carried_by: "they said it plainly" });
    expect(f?.strength).toBeCloseTo(0.7, 5);
    expect(feelingIsStrong(f!)).toBe(true);
    // A level was said: no hint.
    expect((r["feelings"] as Record<string, unknown>)["levelHint"]).toBeUndefined();
  });

  test('2. "self: moved 0.8 — …" is 0.8 and is kept (it was dropped as feeling-unplaced)', async () => {
    const s = server();
    const r = await remember(s, { text: "The first letter from a stranger who uses it.", feelings: ["self: moved 0.8 — a stranger wrote", "owner: proud (0.9)"] });
    const rows = s.counterpart.store.feelingsFor(r["id"] as string);
    expect(rows.map((f) => [f.whose, f.emotion, f.strength])).toEqual([
      ["self", "moved", 0.8],
      ["owner", "proud", 0.9],
    ]);
    expect(r["dropped"]).toBeUndefined();
  });

  test("intensifiers set the level and keep the word; every feeling left ordinary hears the hint once", async () => {
    const s = server();
    const deep = await remember(s, { text: "The night the core first held.", feelings: ["self: deeply moved — it held", "self: a bit uneasy — the size"] });
    const rows = s.counterpart.store.feelingsFor(deep["id"] as string);
    expect(rows.map((f) => f.emotion)).toEqual(["moved", "uneasy"]);
    expect(rows[0]?.strength).toBeCloseTo(levelStrength("strong", "warm", "moved"), 5);
    expect(rows[1]?.strength).toBeLessThan(defaultStrength("uneasy", "uneasy"));
    const plain = await remember(s, { text: "The tests passed on the second try.", feelings: ["self: relieved — second try"] });
    const said = plain["feelings"] as Record<string, unknown>;
    expect(said["atDefault"]).toBe(true);
    expect(said["levelHint"]).toBe(LEVEL_HINT);
    // "ordinary", said out loud, is a level: no hint.
    const ordinary = await remember(s, { text: "The release went out on Thursday with nothing broken and nobody paged overnight.", feelings: ["self: calm (ordinary) — nothing broke"] });
    expect((ordinary["feelings"] as Record<string, unknown>)["levelHint"]).toBeUndefined();
  });

  test("the level table: faint < mild < ordinary < strong < overwhelming for every wheel word; strong passes the fast lane, mild never does", () => {
    for (const e of FEELINGS_WHEEL) {
      const at = FEELING_LEVELS.map((l) => levelStrength(l, e.core, e.key));
      for (let i = 1; i < at.length; i++) expect(at[i] as number).toBeGreaterThan(at[i - 1] as number);
      expect(at[at.length - 1] as number).toBeLessThanOrEqual(1);
      expect(levelStrength("strong", e.core, e.key)).toBeGreaterThanOrEqual(PHYSICS.CORE_FAST_FEELING);
      for (const l of ["faint", "mild", "ordinary"] as const) expect(feelingIsStrong({ strength: levelStrength(l, e.core, e.key), core: e.core, emotion: e.key })).toBe(false);
    }
  });
});

describe("MW1a: remembered strong, back two days later, a night: the fast lane", () => {
  withTwoLanes();
  test("3. the strong one crosses by the fast lane; its unweighed twin does not", async () => {
    const s = server();
    const strong = (await remember(s, { kind: "self", about: "me", text: "Being trusted with the first night mattered to me more than I said.", feelings: ["self: moved (strong) — being trusted"] }))["id"] as string;
    const plain = (await remember(s, { kind: "self", about: "me", text: "Being asked what I thought of the plan mattered to me.", feelings: ["self: moved — being asked"] }))["id"] as string;
    s.counterpart.close();
    closers.splice(0);
    const c = Counterpart.open({ dir, identity: { name: "Mike" }, now: clock });
    closers.push(() => c.close());
    const night = (): ReturnType<typeof runCycle> => {
      dateN += 1;
      return runCycle({ store: c.store, date: date(dateN), cadence: { consolidate: 1 } });
    };
    expect(night().promoted).toEqual([]);
    night();
    night();
    // Two or more lived days after birth: a real use of each.
    expect(c.resolveUse("u1", strong, "referenced").credited).toBe(true);
    expect(c.resolveUse("u1", plain, "referenced").credited).toBe(true);
    const out = night();
    expect(out.promoted.map((p) => [p.id, p.lane])).toEqual([[strong, "fast"]]);
    expect(c.store.physicsOf(plain).promotedIdentity).toBe(false);
  });
});

describe("MW1a: the latest recording wins", () => {
  test("4. a feeling-now at 0.2 on a memory scored 0.8: its intensity falls, and it is no longer strongly felt", async () => {
    const s = server();
    const id = (await remember(s, { kind: "self", about: "me", text: "The review that called my plan careless stung.", emotional: 0.8, feelings: ["self: hurt (strong) — careless"] }))["id"] as string;
    const store = s.counterpart.store;
    expect(emotionalIntensity(store.physicsOf(id))).toBeCloseTo(0.8, 5);
    expect(stronglyFelt(store, id, true)).toBe(true);
    // Read it, then say how it sits now: the apology came.
    await s.call("recall", { session: SESSION, ids: [id] });
    const now = payload(await s.call("remember", { session: SESSION, feelingsNow: [`${id}: calm (0.2) — they apologised and it was fair`] }));
    expect((now["feelingsNow"] as { recorded: number }).recorded).toBe(1);
    const p = store.physicsOf(id);
    expect(p.feelingLater).toBe(true);
    expect(emotionalIntensity(p)).toBeCloseTo(0.2, 5);
    expect(stronglyFelt(store, id, true)).toBe(false);
    // The lived variant keeps its own rule: the strongest felt at the time, beside the score.
    expect(coreFeeling(p, false)).toBeCloseTo(0.8, 5);
    expect(stronglyFelt(store, id, false)).toBe(true);
    // The first feeling is kept as it was.
    expect(store.feelingsFor(id)[0]).toMatchObject({ emotion: "hurt", source: "session" });
  });

  test("without a later recording, the numeric score still holds (a lone emotional score is kept)", async () => {
    const s = server();
    const id = (await remember(s, { text: "The kiln cracked and the month's work went with it.", emotional: 0.9, feelings: ["self: sad — the month"] }))["id"] as string;
    expect(emotionalIntensity(s.counterpart.store.physicsOf(id))).toBeCloseTo(0.9, 5);
  });

  test("a feeling-now takes a level in words: \"<id>: word (level) — …\"", async () => {
    const s = server();
    const id = (await remember(s, { text: "The first install on a stranger's machine.", feelings: ["self: uneasy — strangers"] }))["id"] as string;
    await s.call("recall", { session: SESSION, ids: [id] });
    await s.call("remember", { session: SESSION, feelingsNow: [`${id}: proud (strong) — it worked for them`] });
    const later = s.counterpart.store.feelingsFor(id).find((f) => f.source === "awake");
    expect(later).toMatchObject({ emotion: "proud" });
    expect(later?.strength).toBeCloseTo(levelStrength("strong", later!.core, "proud"), 5);
  });
});

describe("MW1a: the other doors", () => {
  test("session_end: levels read per entry; the hint once for the call, only when every feeling was left ordinary", async () => {
    const s = server();
    const mixed = payload(
      await s.call("session_end", {
        session: SESSION,
        memories: [
          { content: "The owner laughed at the bug name.", feelings: ["self: amused (mild) — the name"] },
          { content: "We shipped the fix before lunch.", feelings: ["self: relieved — before lunch"] },
        ],
      }),
    );
    const outcomes = mixed["outcomes"] as { id: string; feelings: Record<string, unknown> }[];
    const [first] = s.counterpart.store.feelingsFor(outcomes[0]!.id);
    expect(first?.strength).toBeCloseTo(levelStrength("mild", first!.core, first!.emotion), 5);
    expect(mixed["levelHint"]).toBeUndefined();
    for (const o of outcomes) expect(o.feelings["levelHint"]).toBeUndefined();
    const flat = payload(
      await s.call("session_end", {
        session: SESSION,
        memories: [
          { content: "The owner asked about the week ahead.", feelings: ["self: curious — the week"] },
          { content: "The dashboard loaded twice as fast.", feelings: ["self: pleased — twice as fast"] },
        ],
      }),
    );
    expect(flat["levelHint"]).toBe(LEVEL_HINT);
  });

  test("the HTTP door hosted serves: a level in a tools/call reaches the row", async () => {
    const s = openServer({ dir: join(dir, "http"), host: CLAUDE_AI_HOST, env: {}, manifestVersion: () => null });
    closers.push(() => s.counterpart.close());
    const http = await serveHttp({ server: s });
    closers.push(() => http.close());
    let n = 1;
    const rpc = async (method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const res = await fetch(http.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: n++, method, ...(params === undefined ? {} : { params }) }) });
      return (await res.json()) as Record<string, unknown>;
    };
    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-ai", version: "0.1.0" } });
    const woke = (await rpc("tools/call", { name: "wake", arguments: {} }))["result"] as { structuredContent: Record<string, unknown> };
    const session = String(woke.structuredContent["session"]);
    const r = (await rpc("tools/call", { name: "remember", arguments: { session, text: "Wren said the garden notes were the best part of her week.", feelings: ["self: moved (overwhelming) — the best part"] } }))["result"] as {
      structuredContent: Record<string, unknown>;
    };
    const [f] = s.counterpart.store.feelingsFor(r.structuredContent["id"] as string);
    expect(f?.emotion).toBe("moved");
    expect(f?.strength).toBeGreaterThanOrEqual(0.9);
  });

  test("a reflection's feeling takes a level in words, or from the words before it", () => {
    const c = Counterpart.open({ dir, identity: { name: "Mike" }, now: clock });
    closers.push(() => c.close());
    const day = c.store.livedDay();
    const id = c.store.put({ type: "memory", kind: "self", body: "Being trusted with the first night.", salience: { relevance: 0.6, predictive: 0.6 }, physics: { birthDay: day, lastUsedDay: day } });
    const shown = new Set([id]);
    const out = c.reflections.feelAgain({ session: "s-r", shown, feelings: [{ id, emotion: "deeply grateful", carried_by: "the first night" }] });
    expect(out.ok).toBe(true);
    const later = c.store.feelingsFor(id).find((f) => f.source === "awake");
    expect(later?.emotion).toBe("grateful");
    expect(later?.strength).toBeCloseTo(levelStrength("strong", later!.core, "grateful"), 5);
  });

  test("5. the published schemas have no object form: feelings and feelingsNow are strings on every host", () => {
    for (const host of [false, DESKTOP_HOST, CLAUDE_AI_HOST] as const) {
      const defs = toolDefinitions(host) as { name: string; inputSchema: { properties: Record<string, { items?: { type?: unknown; properties?: unknown } }> } }[];
      const remember = defs.find((d) => d.name === "remember")!.inputSchema.properties;
      for (const f of ["feelings", "feelingsNow"]) {
        expect(remember[f]?.items?.type).toBe("string");
        expect(remember[f]?.items?.properties).toBeUndefined();
      }
      const entry = (defs.find((d) => d.name === "session_end")!.inputSchema.properties["memories"] as unknown as { items: { properties: Record<string, { items: { type: unknown } }> } }).items.properties;
      expect(entry["feelings"]?.items.type).toBe("string");
      expect(JSON.stringify([remember, entry])).not.toContain('"strength"');
    }
  });
});
