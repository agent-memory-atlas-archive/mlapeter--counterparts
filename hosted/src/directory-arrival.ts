/**
 * SOMEONE WHO DIDN'T COME THROUGH THE SITE (DIR3, 2026-12-15; ROADMAP, Mike's go). A person who adds the
 * connector from Claude's connectors directory signs up inside the OAuth sign-in and never sees the site's setup
 * page: not its instructions block for Claude, not the claude.ai plugin. So the Allow page and the welcome email
 * point them at both, one plain line each. A site sign-up sees no change.
 *
 * WHO COUNTS AS A SITE SIGN-UP: an account with a landing page recorded (SA1, `accounts.ts#cleanAttribution`).
 * The site sends `land` on every link to /login (counterparts-site `app/_components/source.ts`, the tab's first
 * page here, always set when its storage works), and nothing else does: `r`/`utm_source` can be any tagged link,
 * and the referrer can come from the browser's Referer (claude.ai's included) with no site visit at all. So a
 * sign-up through the directory, an untagged /login, or a site visit whose tab storage failed, has no landing and
 * gets the pointer; accounts made before the landing was kept (`landings`, 2026-12-07, docs/hosted/RUNBOOK.md) too, which is harmless: the pointer is true for them.
 */
import type { Attribution } from "./accounts.js";

/** Did this sign-up come through the site? (`landing` set: see above.) */
export function cameThroughSite(a: Attribution): boolean {
  return a.landing !== null;
}

/** The site's claude.ai setup steps and instructions block: the same address as `pages.ts#SETUP_URL` (a test holds it). */
export const DIRECTORY_SETUP_URL = "https://counterparts.ai/claude-ai/#setup";

/** The account page's plugin step (`pages.ts`, `id="plugin"`), from the server's own origin. */
export function pluginStepUrl(origin: string): string {
  return `${origin.replace(/\/+$/, "")}/account#plugin`;
}

/** The words, one line each, in the voice of the pages and emails around them. */
export const DIRECTORY_WORDS = {
  /** The Allow page and the welcome: where the instructions block is. */
  instructions: "The setup page has the short instructions to give Claude, and the rest of the steps:",
  instructionsLink: "counterparts.ai/claude-ai",
  /** Only to someone the plugin download is offered to (`AppOptions.hooksPluginDownload`, `hooksPluginOnly`). */
  plugin: "Optional, on claude.ai on the web: the Counterparts plugin downloads from your account page:",
  pluginLink: "Add the Counterparts plugin",
} as const;
