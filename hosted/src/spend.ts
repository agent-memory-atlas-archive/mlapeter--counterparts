/**
 * MODEL SPEND, COUNTED BEFORE AND AFTER EACH CALL (DEMO D1, 2026-12-15).
 *
 * A ledger of micro-dollars per POT (a product: `demo`; a resident later) and PERIOD (the
 * caller's key: the demo's is the UTC day, `2026-12-15`; a monthly budget's could be
 * `2026-12`). In the control database (`accounts.sqlite`), beside the settings, so every
 * process (the server, `main.ts demo`) reads the same numbers. Counts only: no person, no
 * store, no words.
 *
 * FAIL CLOSED: before a call, its worst case (`model.ts#worstCaseMicros`) is RESERVED, in
 * one statement that refuses when spent + reserved + this would pass the cap. After it, the
 * reservation is SETTLED to the real cost from the call's usage (or released when the call
 * threw). A process that dies between the two leaves a reservation behind: it counts until
 * the period ends, so a crash can only make the cap stricter, never looser.
 */
import type { Db } from "../../src/core/store/db.js";
import { costMicros, estimateInputTokens, worstCaseMicros } from "./model.js";
import type { Model, ModelRequest, ModelResponse } from "./model.js";

export const SPEND_SCHEMA = `
CREATE TABLE IF NOT EXISTS spend (
  pot TEXT NOT NULL,
  period TEXT NOT NULL,
  spent INTEGER NOT NULL DEFAULT 0,
  reserved INTEGER NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (pot, period)
);
`;

export interface SpendRow {
  /** Micro-dollars settled from real usage. */
  readonly spent: number;
  /** Micro-dollars held by calls still out (or by a process that died mid-call). */
  readonly reserved: number;
  readonly calls: number;
}

/** A reservation the cap refused. A frame catches it and answers in its own words. */
export class OverCap extends Error {
  constructor() {
    super("over the spend cap");
    this.name = "OverCap";
  }
}

export class SpendLedger {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
    this.db.exec(SPEND_SCHEMA);
  }

  row(pot: string, period: string): SpendRow {
    return this.db.get<{ spent: number; reserved: number; calls: number }>("SELECT spent, reserved, calls FROM spend WHERE pot = ? AND period = ?", pot, period) ?? { spent: 0, reserved: 0, calls: 0 };
  }

  /** Spent and reserved together: what the cap is measured against. */
  committed(pot: string, period: string): number {
    const r = this.row(pot, period);
    return r.spent + r.reserved;
  }

  /** Hold `micros` against `capMicros`, or false (nothing held) when it would pass the cap. */
  reserve(pot: string, period: string, micros: number, capMicros: number): boolean {
    return this.db.transaction((): boolean => {
      const r = this.row(pot, period);
      if (r.spent + r.reserved + micros > capMicros) return false;
      this.db.run("INSERT INTO spend (pot, period, reserved) VALUES (?, ?, ?) ON CONFLICT (pot, period) DO UPDATE SET reserved = reserved + excluded.reserved", pot, period, micros);
      return true;
    });
  }

  /** A reservation's end: `held` released, `actual` spent (0 for a call that never ran), one call counted when it ran. */
  settle(pot: string, period: string, held: number, actual: number, ran: boolean): void {
    this.db.run(
      "INSERT INTO spend (pot, period, spent, reserved, calls) VALUES (?, ?, ?, 0, ?) ON CONFLICT (pot, period) DO UPDATE SET spent = spent + excluded.spent, reserved = max(0, reserved - ?), calls = calls + excluded.calls",
      pot,
      period,
      actual,
      ran ? 1 : 0,
      held,
    );
  }
}

/**
 * A `Model` whose every call is reserved before and settled after, against one pot's cap.
 * `period` and `capMicros` are asked at each call, so a day that turns over mid-turn, or a
 * cap changed from another process, takes effect at the next call. A refused reservation
 * throws `OverCap` before anything is sent.
 */
export class MeteredModel implements Model {
  readonly name: string;
  private readonly inner: Model;
  private readonly ledger: SpendLedger;
  private readonly pot: string;
  private readonly period: () => string;
  private readonly capMicros: () => number;
  /** Told each settled call's cost (the frame's aggregates). A throw is swallowed. */
  private readonly onSpent: ((micros: number, servedBy: string) => void) | undefined;

  constructor(opts: { inner: Model; ledger: SpendLedger; pot: string; period: () => string; capMicros: () => number; onSpent?: (micros: number, servedBy: string) => void }) {
    this.inner = opts.inner;
    this.name = `metered(${opts.inner.name})`;
    this.ledger = opts.ledger;
    this.pot = opts.pot;
    this.period = opts.period;
    this.capMicros = opts.capMicros;
    this.onSpent = opts.onSpent;
  }

  async create(req: ModelRequest): Promise<ModelResponse> {
    const period = this.period();
    const held = worstCaseMicros(req.model, estimateInputTokens(req), req.maxTokens);
    if (!this.ledger.reserve(this.pot, period, held, this.capMicros())) throw new OverCap();
    let res: ModelResponse;
    try {
      res = await this.inner.create(req);
    } catch (err) {
      // A call that failed before an answer is released, not spent. (A call the API billed and
      // then failed to return is the rare case this under-counts; the workspace's own limit is
      // the second guard.)
      this.ledger.settle(this.pot, period, held, 0, false);
      throw err;
    }
    // Priced as the model that ANSWERED: a server-side fallback bills at its own rates.
    const servedBy = res.servedBy ?? req.model;
    const actual = costMicros(servedBy, res.usage);
    this.ledger.settle(this.pot, period, held, actual, true);
    try {
      this.onSpent?.(actual, servedBy);
    } catch {
      /* a count, not a gate */
    }
    return res;
  }
}

export const DAY_COUNTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS day_counts (
  pot TEXT NOT NULL,
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (pot, day, name)
);
`;

/**
 * A PRODUCT'S DAILY COUNTS (DEMO D1, plan §7): named whole numbers per pot and UTC day
 * (`visitors`, `messages`, `cap-hits`...). Aggregates only: no person, no store, no words,
 * no address. In the control database beside the spend.
 */
export class DayCounts {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
    this.db.exec(DAY_COUNTS_SCHEMA);
  }

  add(pot: string, day: string, name: string, by = 1): void {
    this.db.run("INSERT INTO day_counts (pot, day, name, n) VALUES (?, ?, ?, ?) ON CONFLICT (pot, day, name) DO UPDATE SET n = n + excluded.n", pot, day, name, by);
  }

  get(pot: string, day: string, name: string): number {
    return this.db.get<{ n: number }>("SELECT n FROM day_counts WHERE pot = ? AND day = ? AND name = ?", pot, day, name)?.n ?? 0;
  }

  /** Every count of `pot` from `sinceDay` (inclusive, `YYYY-MM-DD`), by day then name. */
  since(pot: string, sinceDay: string): { day: string; name: string; n: number }[] {
    return this.db.all<{ day: string; name: string; n: number }>("SELECT day, name, n FROM day_counts WHERE pot = ? AND day >= ? ORDER BY day, name", pot, sinceDay);
  }
}
