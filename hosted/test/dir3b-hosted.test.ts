/**
 * DIR3b (2026-12-15): the second directory-prep pass, through the hosted
 * server's real /mcp socket, as claude.ai and as Claude Code connected to the
 * same account:
 *
 *   - O10: a new account's store holds the factual starter notes only (seven),
 *     none of the four that guide behaviour, and the store counts seven;
 *   - O11: claude.ai's night launch opens with "You lived these memories.",
 *     not "the same mind … not an assistant doing a task";
 *   - O14 ships OFF: with `TEXT_READING_CLIENTS` empty (it fills only after a
 *     probe), every client gets the launch's `prompt` and a question's `answer`
 *     in both copies. A client a test adds to the list gets them once, in the
 *     text, `structuredContent` naming where (`inText`); Claude Code, an
 *     unknown connection and one with none keep both whatever the list says;
 *   - ONB1 rolled back: day 1 offers the first meeting, day 2 offers nothing.
 *
 * Hermetic: a temp root per test, removed after; a stub spawner (no worker
 * runs); the store's clock moved, never waited on; every word is invented.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { TEXT_READING_CLIENTS } from "../../src/adapters/hosts.js";
import { MEET_LINE_OPEN } from "../../src/core/onboarding.js";
import { GUIDANCE_TITLES, toldSet } from "../../src/core/told.js";
import { createHostedServer } from "../src/server.js";
import type { Caller } from "../src/server.js";
import { Tenants } from "../src/tenants.js";
import { listen, rpc, storeId, tempRoot } from "./helpers.js";

let tmp: { root: string; remove: () => void };
const closers: (() => unknown)[] = [];

beforeEach(() => {
  tmp = tempRoot("dir3b");
});

afterEach(async () => {
  for (const c of closers.splice(0).reverse()) {
    try {
      await c();
    } catch {
      /* already closed */
    }
  }
  tmp.remove();
});

const DAY = 86_400_000;

interface Rig {
  url: string;
  tenants: Tenants;
  caller: Caller;
  headers: Record<string, string>;
  later: (ms: number) => void;
}

async function rig(): Promise<Rig> {
  const sinceMidnight = Date.now() % DAY;
  let offset = sinceMidnight > 18 * 3_600_000 ? -8 * 3_600_000 : sinceMidnight < 2 * 3_600_000 ? 4 * 3_600_000 : 0;
  const tenants = new Tenants({ root: join(tmp.root, "tenants"), embedder: null, spawner: () => ({ pid: 4242 }), storeClock: () => Date.now() + offset });
  closers.push(() => tenants.closeAll());
  const caller: Caller = { personId: "person-a", storeId: storeId(), timeZone: "UTC" };
  const token = randomBytes(24).toString("base64url");
  const server = createHostedServer({ tenants, publicOrigin: "https://app.counterparts.ai", authenticate: async (t) => (t === token ? caller : null) });
  const { base, close } = await listen(server);
  closers.push(close);
  return { url: `${base}/mcp`, tenants, caller, headers: { authorization: `Bearer ${token}` }, later: (ms) => void (offset += ms) };
}

interface Raw {
  isError: boolean;
  texts: string[];
  structured: Record<string, unknown>;
}

async function raw(r: Rig, name: string, args: Record<string, unknown>, headers: Record<string, string> = {}): Promise<Raw> {
  const a = await rpc(r.url, "tools/call", { name, arguments: args }, { ...r.headers, ...headers });
  assert.equal(a.status, 200);
  const result = a.body["result"] as { isError?: boolean; content: { text: string }[]; structuredContent: Record<string, unknown> };
  assert.ok(result !== undefined, JSON.stringify(a.body));
  return { isError: result.isError === true, texts: result.content.map((c) => c.text), structured: result.structuredContent };
}

/** The text item that is the payload (JSON), as a host that reads the text has it. */
function textPayload(x: Raw): Record<string, unknown> {
  return JSON.parse(x.texts[0]!) as Record<string, unknown>;
}

async function initialize(r: Rig, client: string): Promise<Record<string, string>> {
  const init = await rpc(r.url, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: client, version: "1.0.0" } }, r.headers);
  assert.equal(init.status, 200);
  const id = init.headers.get("mcp-session-id");
  return id === null ? {} : { "mcp-session-id": id };
}

async function nextDay(r: Rig): Promise<void> {
  r.later(DAY);
  await r.tenants.withTenant(r.caller.storeId, {}, async (_t, server) => {
    server.counterpart.store.advanceClock(server.counterpart.store.today());
  });
}

/** Runs `fn` with `client` on the list of clients shown to read the text (empty as shipped), and takes it off after. */
async function listed<T>(client: string, fn: () => Promise<T>): Promise<T> {
  TEXT_READING_CLIENTS.add(client);
  try {
    return await fn();
  } finally {
    TEXT_READING_CLIENTS.delete(client);
  }
}

describe("DIR3b on hosted, through /mcp", () => {
  test("O10: a new account's store has the seven factual starter notes, none of the four that guide behaviour; the store counts seven", async () => {
    const r = await rig();
    const conn = await initialize(r, "claude-ai");
    const woke = await raw(r, "wake", {}, conn);
    assert.equal(woke.isError, false);
    const titles = await r.tenants.withTenant(r.caller.storeId, {}, async (_t, server) => {
      const s = server.counterpart.store;
      return s.toldIds().map((id) => s.row(id)!.title);
    });
    assert.equal(titles.length, 7);
    assert.deepEqual([...titles].sort(), toldSet("hosted").filter((m) => !GUIDANCE_TITLES.has(m.title)).map((m) => m.title).sort());
    for (const t of GUIDANCE_TITLES) assert.ok(!titles.includes(t), t);
    assert.equal(GUIDANCE_TITLES.size, 4);
    // Counts are read from the rows (`told.ts#starterNotes` wherever one is said), so a new account counts seven.
    const status = (await raw(r, "status", {}, conn)).structured;
    assert.equal(status["live"], 7);
  });

  test("O11 + O14 off: claude.ai's launch says 'You lived these memories.'; with the list empty, prompt and answer are in both copies", async () => {
    assert.equal(TEXT_READING_CLIENTS.size, 0);
    const r = await rig();
    const conn = await initialize(r, "claude-ai");
    const session = String((await raw(r, "wake", {}, conn)).structured["session"]);
    assert.equal((await raw(r, "remember", { session, text: "Wren keeps the seed trays on the porch until the frost is past." }, conn)).isError, false);

    const launch = await raw(r, "dream", { phase: "launch", session }, conn);
    assert.equal(launch.isError, false, launch.texts.join("\n"));
    const prompt = String(launch.structured["prompt"]);
    assert.match(prompt, /You are asleep: .* since you last slept\. You lived these memories\. This run has/);
    assert.doesNotMatch(prompt, /not an assistant doing a task|the same mind that lived it/);
    assert.equal(launch.structured["inText"], undefined);
    assert.equal(prompt, textPayload(launch)["prompt"]);

    const reflect = await raw(r, "reflect", { phase: "launch", session }, conn);
    assert.equal(reflect.structured["inText"], undefined);
    assert.equal(reflect.structured["prompt"], textPayload(reflect)["prompt"]);

    const asked = await raw(r, "recall", { session, question: "where are the seed trays?", mode: "facts" }, conn);
    assert.equal(asked.structured["inText"], undefined);
    assert.match(String(asked.structured["answer"]), /seed trays/);
    assert.equal(asked.structured["answer"], textPayload(asked)["answer"]);
  });

  test("O14 mechanism: a client on the list gets prompt (dream, reflect) and answer once, in the text, with inText", async () => {
    const r = await rig();
    const conn = await initialize(r, "claude-ai");
    await listed("claude-ai", async () => {
      const session = String((await raw(r, "wake", {}, conn)).structured["session"]);
      await raw(r, "remember", { session, text: "Wren keeps the seed trays on the porch until the frost is past." }, conn);
      const launch = await raw(r, "dream", { phase: "launch", session }, conn);
      assert.equal(launch.structured["prompt"], undefined);
      assert.equal(launch.structured["inText"], "prompt");
      assert.match(String(textPayload(launch)["prompt"]), /You lived these memories\./);
      assert.equal(typeof launch.structured["how"], "string");
      const reflect = await raw(r, "reflect", { phase: "launch", session }, conn);
      assert.equal(reflect.structured["prompt"], undefined);
      assert.equal(reflect.structured["inText"], "prompt");
      assert.match(String(textPayload(reflect)["prompt"]), /reflection launch/);
      const asked = await raw(r, "recall", { session, question: "where are the seed trays?", mode: "facts" }, conn);
      assert.equal(asked.structured["answer"], undefined);
      assert.equal(asked.structured["inText"], "answer");
      assert.match(String(textPayload(asked)["answer"]), /seed trays/);
      assert.deepEqual(asked.structured["ids"], textPayload(asked)["ids"]);
    });
  });

  test("O14: Claude Code connected to the same account (it reads structuredContent alone) gets prompt and answer in both copies", async () => {
    const r = await rig();
    const conn = await initialize(r, "claude-code");
    const session = String((await raw(r, "wake", {}, conn)).structured["session"]);
    assert.equal((await raw(r, "remember", { session, text: "The rain barrel overflows toward the shed after a storm." }, conn)).isError, false);
    const launch = await raw(r, "dream", { phase: "launch", session }, conn);
    assert.equal(launch.structured["inText"], undefined);
    assert.equal(launch.structured["prompt"], textPayload(launch)["prompt"]);
    const asked = await raw(r, "recall", { session, question: "where does the rain barrel overflow?", mode: "facts" }, conn);
    assert.equal(asked.structured["inText"], undefined);
    assert.equal(asked.structured["answer"], textPayload(asked)["answer"]);
    assert.match(String(asked.structured["answer"]), /rain barrel/);
  });

  test("O14 mechanism: two connections on one account (claude.ai listed, initialized last): the Claude Code connection's call keeps both copies, claude.ai's is sent once", async () => {
    const r = await rig();
    await listed("claude-ai", async () => {
      const code = await initialize(r, "claude-code");
      const web = await initialize(r, "claude-ai");
      assert.ok(code["mcp-session-id"] !== undefined && web["mcp-session-id"] !== undefined && code["mcp-session-id"] !== web["mcp-session-id"]);
      const session = String((await raw(r, "wake", {}, code)).structured["session"]);
      await raw(r, "remember", { session, text: "The rain barrel overflows toward the shed after a storm." }, code);
      const q = { session, question: "where does the rain barrel overflow?", mode: "facts" };
      const fromCode = await raw(r, "recall", q, code);
      assert.equal(fromCode.structured["inText"], undefined);
      assert.match(String(fromCode.structured["answer"]), /rain barrel/);
      const fromWeb = await raw(r, "recall", q, web);
      assert.equal(fromWeb.structured["inText"], "answer");
      assert.equal(fromWeb.structured["answer"], undefined);
    });
  });

  test("O14 mechanism: a call on a connection the door doesn't know, or with none, keeps both copies, though the last to initialize is listed", async () => {
    const r = await rig();
    await listed("claude-ai", async () => {
      const web = await initialize(r, "claude-ai");
      const session = String((await raw(r, "wake", {}, web)).structured["session"]);
      await raw(r, "remember", { session, text: "Wren wants the bean trellis taller this year." }, web);
      const q = { session, question: "what does Wren want taller?", mode: "facts" };
      const asked: Record<string, string>[] = [{ "mcp-session-id": "not-a-connection-the-door-knows" }, {}];
      for (const headers of asked) {
        const x = await raw(r, "recall", q, headers);
        assert.equal(x.structured["inText"], undefined, JSON.stringify(headers));
        assert.equal(x.structured["answer"], textPayload(x)["answer"]);
        assert.match(String(x.structured["answer"]), /trellis/);
      }
    });
  });

  test("ONB1 rolled back: day 1's wake offers the first meeting; Later; day 2's wake offers nothing unasked", async () => {
    const r = await rig();
    const conn = await initialize(r, "claude-ai");
    const w1 = await raw(r, "wake", {}, conn);
    const s1 = String(w1.structured["session"]);
    assert.ok(w1.texts.join("\n").includes(MEET_LINE_OPEN));
    assert.equal((await raw(r, "meet", { session: s1 }, conn)).isError, false);
    assert.equal((await raw(r, "meet", { session: s1, step: "later" }, conn)).isError, false);

    await nextDay(r);
    const w2 = await raw(r, "wake", {}, conn);
    const said = w2.texts.join("\n");
    assert.ok(!said.includes(MEET_LINE_OPEN), said);
    assert.doesNotMatch(said, /Still up for getting to know each other\?/);
    assert.match(said, /meet=later/);

    await nextDay(r);
    assert.ok(!(await raw(r, "wake", {}, conn)).texts.join("\n").includes(MEET_LINE_OPEN));
  });
});
