/**
 * THE RE-WEIGH (MW1b, 2026-12-16; COORDINATOR's brief, after MW1a #1008):
 * a one-time, capped offer in the nightly reflection.
 *
 * From 0.3.10 (2026-09-30, wheel v2) a feeling's strength could be left out,
 * and writers left it out: a feeling with no number is stored at its word's
 * default, capped at 0.55 (`store/feelings.ts#defaultStrength`), which sits
 * under the core's fast lane (0.6) by design. From 0.4.0 the published form
 * could not carry a strength at all. MW1a (0.4.9) made a level sayable
 * ("moved (strong)") and made the latest recording set the weight — but it
 * invents no strengths, so the rows written in between keep "there was a
 * feeling" and lost "how much" (MW1 investigation §1, §3: 2% of session
 * feelings reached 0.6 on days 10-52, against 28% on days 0-9).
 *
 * So the reflection is offered, a few a night, the memories that could be
 * core (about me or us, a core kind, not a plan, not core already) written in
 * that window whose every feeling sits at its word's default, and asked how
 * each feels NOW, with a level. A feeling it records goes through the
 * reflection's own door (`Reflections#laterFeeling`), so MW1a's latest-wins
 * reads it: higher or lower. Nothing is invented: passing one by changes
 * nothing, and each is offered once (`detail.reweigh.offered` on the
 * reflection's row, read across every finished reflection). When the set is
 * exhausted the offer stops.
 *
 * How people do it: a memory's emotional weight is set by arousal strength,
 * not by its mere presence (McGaugh), and a memory retrieved later can be
 * re-weighed by what is known now (reconsolidation, Nader). A static
 * backfill would guess the strength; this asks, on retrieval.
 *
 * Pure: the caller hands the rows. `tools/audit/reweigh-measure.ts` reads a
 * store copy through the same functions.
 */
import { defaultStrength } from "../store/feelings.js";

/**
 * THE WINDOW, as calendar dates a memory was learned on (`learned_on`): from
 * 0.3.10's day, when strength became optional, up to MW1a's merge, after
 * which a writer is asked for a level and a default is a choice. Calendar
 * dates, not lived days: lived days are each store's own (the owner's days
 * 10-85 are these dates; a hosted store's are not). `UNTIL` is exclusive.
 */
export const REWEIGH_WINDOW = { FROM: "2026-10-01", UNTIL: "2026-12-16" } as const;

/** One stored feeling, as the default check reads it. */
export interface ReweighFeeling {
  readonly strength: number;
  readonly core: string;
  readonly emotion: string;
  readonly other_word?: string | null;
}

/**
 * EVERY FEELING AT ITS WORD'S DEFAULT (and at least one): what a writer who
 * gave no number left. False for a memory with no feeling — nothing was lost
 * there — and for one where any feeling carries a strength of its own.
 */
export function onlyDefaultFeelings(feelings: readonly ReweighFeeling[]): boolean {
  if (feelings.length === 0) return false;
  return feelings.every((f) => Math.abs(f.strength - defaultStrength(f.core, f.emotion, f.other_word ?? null)) < 1e-6);
}

/** Learned inside the window (`REWEIGH_WINDOW`). */
export function inReweighWindow(learnedOn: string | null | undefined): boolean {
  if (typeof learnedOn !== "string" || learnedOn.length < 10) return false;
  const d = learnedOn.slice(0, 10);
  return d >= REWEIGH_WINDOW.FROM && d < REWEIGH_WINDOW.UNTIL;
}

/** What the order reads off one candidate. */
export interface ReweighCandidate {
  readonly id: string;
  /** Came back awake at least `gap` lived days after it was made (the fast lane's spacing). */
  readonly spaced: boolean;
  readonly uses: number;
  readonly createdAt: number;
}

/**
 * THE ORDER: the ones that came back spaced first — a strong feeling-now is
 * all the fast lane still asks of them, so the edge they lost is the one the
 * offer gives back — then the most used, then the oldest, then the id. At
 * most `cap`.
 */
export function orderReweigh(candidates: readonly ReweighCandidate[], cap: number): string[] {
  return [...candidates]
    .sort((a, b) => Number(b.spaced) - Number(a.spaced) || b.uses - a.uses || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
    .slice(0, Math.max(0, cap))
    .map((c) => c.id);
}

/** What the row keeps (`detail.reweigh`): offered at begin; felt at finish. */
export interface ReweighDetail {
  readonly offered: readonly string[];
  readonly felt?: readonly string[];
  /** Answered "ordinary": a pass in words, nothing written (MW1b review). */
  readonly ordinary?: readonly string[];
}

/** The re-weigh a reflection row's detail records, or null. Pure. */
export function reweighOf(detail: Record<string, unknown>): ReweighDetail | null {
  const raw = detail["reweigh"];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { offered: ids(rec["offered"]), ...(rec["felt"] === undefined ? {} : { felt: ids(rec["felt"]) }), ...(rec["ordinary"] === undefined ? {} : { ordinary: ids(rec["ordinary"]) }) };
}

/** One offered memory as the bundle shows it. */
export interface ReweighItem {
  readonly id: string;
  /** Its line. */
  readonly text: string;
  /** The calendar date it was learned on. */
  readonly learned: string;
  /** Its feelings as recorded: the words, whose. */
  readonly feelings: string;
}

/** What the reflection is told when some are offered (said only then). */
export function reweighAsk(n: number): string {
  return `- reweigh (once each, a few a night until none are left): ${String(n)} ${n === 1 ? "memory" : "memories"} about you or the two of you, from a stretch when feelings were written without how strong they were, so each sits at its word's ordinary strength. For each you can tell, record how it feels to you now in feelings, with a level — level: faint, mild, strong or overwhelming (or a strength 0-1). A feeling recorded now sets how strongly it is held, lower as well as higher: strong only for what really is, and before you lower one, read it whole (recall by id), not from its line here. "ordinary", or leaving one out, is a pass: it stays as it is and nothing is written. None is offered again. These do not count toward the feelings limit.`;
}

/** The characters of one offered memory's line, and of its feelings' words. CAL. */
export const REWEIGH_LINE_CHARS = 300;
export const REWEIGH_FEELINGS_CHARS = 120;

/**
 * THE SET RAN OUT (MW1b review): a store meta key, written the first time the
 * offer comes back empty, after which the reflection no longer scans for it.
 * The window is closed (`REWEIGH_WINDOW.UNTIL` is past), so a set that ran
 * out does not grow back. Set to "1" by hand, it also stops one store's
 * offer (hosted: one tenant).
 */
export const REWEIGH_DONE_KEY = "dream.reweigh.done";
