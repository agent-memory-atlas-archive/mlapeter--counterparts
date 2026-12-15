/**
 * DEL2 (2026-12-15) on hosted: the live finding's own road. A chat saves a
 * memory and writes a chapter titled after it; a later chat deletes the
 * memory over `/mcp`. The chapter's title goes at once, its sentence is told
 * and left out of both wake doors, and an undo puts the title back. A new
 * store, as the reviewer's is (below `MIN_WORD_STORE`).
 *
 * Hermetic: a temp data root per test, removed after it. No network, no
 * bucket, no live store.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import { HOOKS_VERSION, HOOKS_WAKE_PATH } from "../src/hooks-door.js";
import { localDate } from "../../src/core/time.js";
import { rpc, tempRoot, tool } from "./helpers.js";
import { bearer, connect, rig } from "./oauth-rig.js";
import type { Rig } from "./oauth-rig.js";

const TITLE = "Prefers vrelnox morning flights";
const VICTIM = "Sam prefers vrelnox morning flights, never the late ones.";
const CHAPTER_WORDS = "Sam said he prefers vrelnox morning flights for the trip.";
const CHAPTER_KEEP = "We talked through the Lisbon plans over coffee.";
const WORD = "vrelnox";

let tmp: { root: string; remove: () => void };
const closers: (() => Promise<void>)[] = [];
beforeEach(() => {
  tmp = tempRoot("del2-titles");
});
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c().catch(() => undefined);
  tmp.remove();
});

async function wakes(r: Rig, url: string, access: string, key: string): Promise<string[]> {
  const viaTool = await rpc(url, "tools/call", { name: "wake", arguments: {} }, bearer(access));
  assert.equal(viaTool.status, 200);
  const res = await fetch(`${r.origin}${HOOKS_WAKE_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...bearer(key) },
    body: JSON.stringify({ v: HOOKS_VERSION, event: "SessionStart", budgetMs: 5000 }),
  });
  assert.equal(res.status, 200);
  const hook = (await res.json()) as { hookSpecificOutput: { additionalContext: string } };
  return [JSON.stringify(viaTool.body["result"]), hook.hookSpecificOutput.additionalContext];
}

describe("DEL2 on hosted: delete_memory takes the title off the chapter named after it", () => {
  test("titled chapter: the title goes at once, the sentence is told and left out of both wakes; undo puts the title back", async () => {
    const r = await rig(tmp.root, { hooksDoor: true });
    closers.push(r.close);
    const c = await connect(r, { email: "del2@example.com", invite: r.app.accounts.createInvite().code });
    const cookie = c.browser.jar.get("cp_session|/")!.v;
    const personId = r.app.accounts.sessionPerson(cookie)!;
    const storeId = r.app.accounts.person(personId)!.storeId!;
    const made = r.app.accounts.hooksKeys.issue(personId, "test");
    assert.ok(made.ok);
    const url = `${r.origin}/mcp`;
    const auth = bearer(c.access);

    // Chat A: the memory, and a chapter titled after it.
    const a = String((await tool(url, "wake", {}, auth))["session"]);
    const id = String((await tool(url, "remember", { session: a, kind: "fact", text: VICTIM, title: TITLE, about: "owner" }, auth))["id"]);
    const ch = await tool(url, "chapter", { session: a, title: TITLE, text: `${CHAPTER_WORDS} ${CHAPTER_KEEP} ${"The rest went to hotels and trains. ".repeat(6)}` }, auth);
    const episode = String(ch["episodeId"]);
    const publish = (): Promise<void> =>
      r.app.tenants.withTenant(storeId, {}, async (_t, server) => {
        const cp = server.counterpart;
        cp.rebrief({ budgetBytes: 9000, at: localDate(Date.now(), cp.store.zone()) });
        (cp as unknown as { reportedBudget: number | null }).reportedBudget = null;
      });
    await publish();
    // NOT VACUOUS: both wake doors list the chat by the chapter's title.
    for (const w of await wakes(r, url, c.access, made.key)) assert.ok(w.includes(TITLE), w);

    // Chat B: shown, then deleted.
    const b = String((await tool(url, "wake", {}, auth))["session"]);
    await tool(url, "recall", { session: b, ids: [id] }, auth);
    const held = await tool(url, "delete_memory", { session: b, id }, auth);
    assert.equal(held["reason"], "held");
    const note = String(held["note"]);
    assert.ok(note.includes("Its title is also off one chapter named after it."), note);
    assert.ok(note.includes(`It's also mentioned in one journal chapter (${episode}`), note);
    assert.ok(note.includes('Say "remove it now"'), note);
    assert.ok(!note.replace(/^Deleted: "[^"]*"\./, "").includes(WORD));

    await publish();
    for (const w of await wakes(r, url, c.access, made.key)) {
      assert.ok(!w.includes(WORD), `a wake door still names it: ${w}`);
      // Listed by its id alone: its first words may say what the memory said.
      assert.ok(/untitled chapter\\?" \(epi_/.test(w) && w.includes(`(${episode})`), w);
    }
    const title = await r.app.tenants.withTenant(storeId, {}, async (_t, server) => server.counterpart.store.row(episode)?.title ?? null);
    assert.equal(title, null);

    const undo = await tool(url, "delete_memory", { session: b, id, undo: true }, auth);
    assert.ok(String(undo["note"]).includes("Its title is back on what was named after it."));
    const back = await r.app.tenants.withTenant(storeId, {}, async (_t, server) => server.counterpart.store.row(episode)?.title ?? null);
    assert.equal(back, TITLE);
  });
});
