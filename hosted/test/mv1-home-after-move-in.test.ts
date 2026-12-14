/**
 * MV1 (2026-12-14, board #145, from REEL1): four lines the hosted home said wrong after a memory moved in from a
 * computer, each through the real door.
 *
 * The real path: a local temp store used on three days some weeks back (the memory server's `remember`, its clock
 * moved by the session-end cycle on each date), with its starter notes and one card; `export --move-up`'s own
 * function; a sign-up that connects nothing; the account page's upload through `createApp` (its CSRF token); then
 * the hosted home as a browser reads it: the page itself (its meta tags) and `/dashboard/api/overview` and
 * `/api/mind`, with the page's own `start.js` turning them into words.
 *
 *   1. a never-connected account is asked to connect, not to "connect it again";
 *   2. Home's day is the wake's and the self page's (the lived day, as is), not one more;
 *   3. nothing moved in counts as "new today" (only what is written today does);
 *   4. "N memories moved in" is the home's own count.
 *
 * Hermetic: a temp data root per test, removed after; in-memory mail; a stub spawner; no network, no live store.
 * Every word is invented.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { moveUpExport } from "../../src/adapters/cli/move-up.js";
import { openServer } from "../../src/adapters/mcp/index.js";
import type { SpawnPlan } from "../../src/adapters/spawn.js";
import { Store } from "../../src/core/store/index.js";
import { plantTold } from "../../src/core/told.js";
import { neverConnectedOf } from "../src/pages.js";
import { tempRoot, tool } from "./helpers.js";
import { Browser, bearer, connect, csrfOf, rig, signInByLink } from "./oauth-rig.js";
import type { Rig } from "./oauth-rig.js";

interface StartModule {
  startWords(x: { ai: string | null; hello: boolean; count: number; setup?: boolean; first?: boolean }): { heading: string; line: string | null; button: { label: string; href: string } | null };
  statCards(hero: { day: number; newToday: number; memories: number }): [string, string][];
}
const start = (await import(new URL("../../src/adapters/dashboard/web/pages/home/sections/start.js", import.meta.url).href)) as StartModule;

const CLAUDE_AI_ID = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const CLAUDE_AI_DOC = { client_id: CLAUDE_AI_ID, client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] };
const DAY_MS = 24 * 60 * 60 * 1000;
/** The local days of use: three dates, a day apart, ending about five weeks before now, each at midday UTC. */
const DAYS_OF_USE = 3;
const PER_DAY = 2;

let tmp: { root: string; remove: () => void };
const closers: (() => unknown)[] = [];
beforeEach(() => {
  tmp = tempRoot("mv1");
});
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) {
    try {
      await c();
    } catch {
      /* closed */
    }
  }
  tmp.remove();
});

/**
 * A local store used on three days, five weeks ago: each day the session-end cycle moves its clock, then two
 * memories are written. Its starter notes are planted and one card (the self subject) is made, as a real store has.
 * Then `export --move-up`'s file. Returns what the local store says of itself.
 */
async function usedLocally(): Promise<{ file: string; livedDay: number; written: number; exported: number }> {
  const dir = join(tmp.root, "local", "store");
  // Midday UTC (morning in Denver), so instants a day apart never share a local date across a clock change.
  const midday = Math.floor(Date.now() / DAY_MS) * DAY_MS + 18 * 60 * 60 * 1000;
  let now = midday - 37 * DAY_MS;
  const server = openServer({ dir, host: "claude-code", env: {}, timeZone: "America/Denver", storeNow: () => now, now: () => now, scopesFile: join(tmp.root, "local", "scopes.json"), lifecycle: { spawner: (_p: SpawnPlan) => ({ pid: 4242 }) }, manifestVersion: () => null });
  let livedDay = 0;
  try {
    for (let d = 0; d < DAYS_OF_USE; d++) {
      now = midday - (37 - d) * DAY_MS;
      await server.counterpart.sessionEnd();
      for (let i = 0; i < PER_DAY; i++) {
        const out = await server.call("remember", { session: `s${String(d)}`, text: `Day ${String(d)}, note ${String(i)}: the bakery's oven timer number ${String(d * 10 + i)} was replaced.` });
        assert.equal((out.structuredContent as Record<string, unknown>)["stored"], true, JSON.stringify(out.structuredContent));
      }
    }
    plantTold(server.counterpart.store, "local");
    server.counterpart.schemas.ensureSelfSubject();
    livedDay = server.counterpart.store.livedDay();
  } finally {
    server.counterpart.close();
  }
  const store = Store.open({ dir, observer: true });
  try {
    const r = await moveUpExport(store, { file: join(tmp.root, "local", "up", "mine"), version: "0.0.1" });
    assert.equal(r.reason, "");
    return { file: r.file, livedDay, written: DAYS_OF_USE * PER_DAY, exported: r.memories };
  } finally {
    store.close();
  }
}

interface MovedIn {
  r: Rig;
  me: Browser;
  personId: string;
  words: string;
  local: { livedDay: number; written: number; exported: number };
}

/** Signed up (nothing connected), then the move-in through the account page, as Reel's was. */
async function movedIn(email = "baker@example.com"): Promise<MovedIn> {
  const local = await usedLocally();
  const r = await rig(tmp.root, { moveIn: true });
  closers.push(() => r.close());
  r.cimd.set(CLAUDE_AI_ID, CLAUDE_AI_DOC);
  const me = new Browser(r.origin);
  await signInByLink(r, me, email, r.app.accounts.createInvite().code, "/account");
  const personId = r.app.accounts.sessionPerson(me.jar.get("cp_session|/")?.v ?? null)!;
  const html = await (await me.go("/account")).text();
  const res = await me.go("/account/import", {
    method: "POST",
    headers: { origin: r.origin, "content-type": "application/octet-stream", "x-csrf-token": csrfOf(html) },
    body: new Uint8Array(readFileSync(local.file)),
  });
  const body = (await res.json()) as { ok?: boolean; words?: string };
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.ok, true);
  return { r, me, personId, words: String(body.words), local };
}

interface Hero {
  memories: number;
  newToday: number;
  starter: number;
  day: number;
}

async function home(me: Browser): Promise<{ html: string; hero: Hero; meta: (name: string) => string | null }> {
  const page = await me.go("/dashboard/");
  assert.equal(page.status, 200);
  const html = await page.text();
  const over = await me.go("/dashboard/api/overview");
  assert.equal(over.status, 200);
  const hero = ((await over.json()) as { hero: Hero }).hero;
  const meta = (name: string): string | null => new RegExp(`<meta name="${name}" content="([^"]*)">`).exec(html)?.[1] ?? null;
  return { html, hero, meta };
}

/** The top block's words as the page's script makes them from the served tags. */
function wordsOf(h: Awaited<ReturnType<typeof home>>): ReturnType<StartModule["startWords"]> {
  return start.startWords({ ai: h.meta("counterparts-ai"), hello: h.meta("counterparts-welcome") === "hello", count: h.hero.memories, setup: h.meta("counterparts-setup") === "unfinished", first: h.meta("counterparts-connect") === "first" });
}

describe("MV1: the hosted home after a move-in, through the real door", () => {
  test("1. never connected: asked to connect, not to connect again; the account page agrees (its first steps)", async () => {
    const m = await movedIn();
    const h = await home(m.me);
    assert.equal(h.meta("counterparts-ai"), "none");
    assert.equal(h.meta("counterparts-connect"), "first");
    const w = wordsOf(h);
    assert.ok(h.hero.memories > 0);
    assert.equal(w.line, "Connect it to keep going.");
    assert.deepEqual(w.button, { label: "Connect your AI", href: "/account" });
    // /account says the same: the setup steps, with no connection rows to mend.
    const account = await (await m.me.go("/account")).text();
    assert.match(account, /<h1>Connect your AI<\/h1>/);
    assert.doesNotMatch(account, /connect again/);

    // Connected now: the tag goes, the button is the AI's.
    const c = await connect(m.r, { browser: m.me, clientId: CLAUDE_AI_ID, signIn: async () => assert.fail("already signed in") });
    const after = await home(m.me);
    assert.equal(after.meta("counterparts-ai"), "claude");
    assert.equal(after.meta("counterparts-connect"), null);
    // Used (a tool call), then disconnected from the account page: no row is left, and the line is "again".
    await tool(`${m.r.origin}/mcp`, "wake", {}, bearer(c.access));
    const settings = await (await m.me.go("/account")).text();
    const id = /action="\/account\/disconnect"><input type="hidden" name="csrf" value="([^"]+)"><input type="hidden" name="id" value="([^"]+)">/.exec(settings);
    assert.ok(id !== null, "a Disconnect form");
    const gone = await m.me.go("/account/disconnect", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: m.r.origin }, body: new URLSearchParams({ csrf: id[1]!, id: id[2]! }).toString(), redirect: "manual" });
    assert.ok(gone.status < 400, String(gone.status));
    const back = await home(m.me);
    assert.equal(back.meta("counterparts-ai"), "none");
    assert.equal(back.meta("counterparts-connect"), null);
    assert.equal(wordsOf(back).line, "Connect it again to keep going.");
    assert.equal(neverConnectedOf(m.r.app.accounts, m.personId, []), false);
  });

  test("2. one day count: Home's day card says the day the self page and the moved store say", async () => {
    const m = await movedIn();
    assert.equal(m.local.livedDay, DAYS_OF_USE, "the first day of use is day 1");
    const h = await home(m.me);
    assert.equal(h.hero.day, DAYS_OF_USE);
    const mind = await m.me.go("/dashboard/api/mind");
    assert.equal(mind.status, 200);
    const opening = ((await mind.json()) as { opening: string }).opening;
    assert.equal(opening, `Day ${String(DAYS_OF_USE)} · Who I am`);
    const cards = start.statCards(h.hero);
    assert.deepEqual(cards[0], [`Day ${String(DAYS_OF_USE)}`, "of use"]);
  });

  test("3. nothing moved in is new today; a memory written today is", async () => {
    const m = await movedIn();
    const h = await home(m.me);
    assert.equal(h.hero.newToday, 0);
    assert.ok(!start.statCards(h.hero).some(([big]) => /new today/.test(big)), JSON.stringify(start.statCards(h.hero)));
    // Connected and used today: that one is new today, and only it.
    const c = await connect(m.r, { browser: m.me, clientId: CLAUDE_AI_ID, signIn: async () => assert.fail("already signed in") });
    const url = `${m.r.origin}/mcp`;
    const session = String((await tool(url, "wake", {}, bearer(c.access)))["session"]);
    const out = await tool(url, "remember", { session, text: "The January oven service is booked for the 9th." }, bearer(c.access));
    assert.equal(out["stored"], true, JSON.stringify(out));
    const later = await home(m.me);
    assert.equal(later.hero.newToday, 1);
    assert.deepEqual(start.statCards(later.hero).find(([big]) => /new today/.test(big)), ["1 new today", "remembered since this morning"]);
    // Written before the clock moved: the day's boundary advances the lived day past the one it was born on, and it
    // is still today's.
    const storeId = m.r.app.accounts.person(m.personId)!.storeId!;
    const advanced = await m.r.app.tenants.withTenant(storeId, { timeZone: "America/Denver" }, (t, server) =>
      t.serial(async () => {
        await server.counterpart.sessionEnd();
        return server.counterpart.store.livedDay();
      }),
    );
    assert.equal(advanced, DAYS_OF_USE + 1);
    const next = await home(m.me);
    assert.equal(next.hero.day, DAYS_OF_USE + 1);
    assert.equal(next.hero.newToday, 1);
  });

  test("4. one memory count: 'N memories moved in' is the number the home says next", async () => {
    const m = await movedIn();
    const h = await home(m.me);
    // The written memories and the one card; the starter notes apart, as the home counts them.
    assert.equal(h.hero.memories, m.local.written + 1);
    assert.ok(h.hero.starter > 0);
    assert.match(m.words, new RegExp(`^Your memory is online: ${String(h.hero.memories)} memories moved in\\.`));
    // And the local export said the same number before the upload.
    assert.equal(m.local.exported, h.hero.memories);
    assert.equal(wordsOf(h).heading, `Your AI remembers ${String(h.hero.memories)} things about you`);
  });
});
