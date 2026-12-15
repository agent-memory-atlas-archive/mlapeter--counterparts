/**
 * DIR3b (2026-12-15) changed the claude.ai surfaces only (hosted and the local
 * claude.ai door). Claude Code's and Desktop's results stay byte for byte what
 * they were:
 *
 *   - the night's launch prompt opens with "You are the same mind that lived
 *     it — not an assistant doing a task." (O11 softened claude.ai's alone);
 *   - launch's `prompt` (dream and reflect) and a question's `answer` ride in
 *     BOTH the text and `structuredContent`, the two copies one payload (O14
 *     ships off, and never cuts for these hosts);
 *   - a local plant is all eleven starters (O10 is hosted's new accounts);
 *     ONB1's second offer stays (`onboarding.test.ts`).
 *
 * Hermetic: a fresh temp store per test, removed after; a stub spawner.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DESKTOP_HOST } from "../src/adapters/hosts.js";
import { McpServer, openServer } from "../src/adapters/mcp/index.js";
import type { ToolResult } from "../src/adapters/mcp/server-options.js";
import type { SpawnPlan } from "../src/adapters/spawn.js";
import { recordSession } from "../src/adapters/sessions.js";
import { Counterpart } from "../src/core/counterpart.js";
import { HOSTED_MEET_OFFER_DAYS, MEET_OFFER_DAYS } from "../src/core/onboarding.js";
import { GUIDANCE_TITLES, plantTold, toldSet } from "../src/core/told.js";

let root: string;
const closers: (() => unknown)[] = [];

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "counterparts-dir3b-local-")));
});

afterEach(async () => {
  for (const c of closers.splice(0).reverse()) {
    try {
      await c();
    } catch {
      /* already closed */
    }
  }
  rmSync(root, { recursive: true, force: true });
});

const OLD_OPENING = "You are the same mind that lived it — not an assistant doing a task. This run has";

/** The two copies are one payload, the field in both. */
function bothCopies(r: ToolResult, field: string): string {
  const text = JSON.parse(r.content[0]!.text) as Record<string, unknown>;
  expect(r.structuredContent["inText"]).toBeUndefined();
  expect(typeof r.structuredContent[field]).toBe("string");
  expect(r.structuredContent[field]).toBe(text[field]);
  expect(text).toEqual(r.structuredContent);
  return String(r.structuredContent[field]);
}

describe("DIR3b leaves every local host as it was", () => {
  test("Claude Code: the launch's old opening; prompt and answer in both copies", async () => {
    const dir = join(root, "store-cc");
    const c = Counterpart.open({ dir, identity: { name: "Wren" } });
    closers.push(() => c.close());
    recordSession(dir, { sessionId: "s1", scope: "proj", phase: "start" });
    const s = new McpServer({ counterpart: c, scope: "proj", registryDir: dir, session: "s1" });
    expect((await s.call("remember", { session: "s1", text: "The cold frame lid sticks in the morning damp." })).isError).not.toBe(true);
    const prompt = bothCopies(await s.call("dream", { phase: "launch", session: "s1" }), "prompt");
    expect(prompt).toContain(OLD_OPENING);
    expect(prompt).not.toContain("You lived these memories.");
    expect(prompt).toBe(c.dreams.launchPrompt({ session: "s1" }));
    bothCopies(await s.call("reflect", { phase: "launch", session: "s1" }), "prompt");
    expect(bothCopies(await s.call("recall", { session: "s1", question: "what sticks in the morning damp?", mode: "facts" }), "answer")).toContain("cold frame");
  });

  test("Desktop: the launch's old opening; prompt and answer in both copies", async () => {
    const s = openServer({ dir: join(root, "store-desktop"), host: DESKTOP_HOST, env: {}, lifecycle: { spawner: (_p: SpawnPlan) => ({ pid: 4242 }) }, manifestVersion: () => null });
    closers.push(() => s.counterpart.close());
    const session = String((await s.call("wake", {})).structuredContent["session"]);
    await s.call("remember", { session, text: "The seed order went in on Tuesday." });
    expect(bothCopies(await s.call("dream", { phase: "launch", session }), "prompt")).toContain(OLD_OPENING);
    expect(bothCopies(await s.call("recall", { session, question: "when did the seed order go in?", mode: "facts" }), "answer")).toContain("seed order");
  });

  test("a local plant is all eleven; only hosted's new accounts leave the four out; local's meeting offer cap is ONB1's", () => {
    const c = Counterpart.open({ dir: join(root, "store-plant") });
    closers.push(() => c.close());
    expect(plantTold(c.store, "local")).toHaveLength(11);
    const titles = c.store.toldIds().map((id) => c.store.row(id)!.title);
    for (const t of GUIDANCE_TITLES) expect(titles).toContain(t);
    expect(toldSet("hosted")).toHaveLength(11);
    expect(MEET_OFFER_DAYS).toBe(2);
    expect(HOSTED_MEET_OFFER_DAYS).toBe(1);
  });
});
