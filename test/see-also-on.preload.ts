/**
 * Preloaded into a hook process a test spawns (`bun --preload`), so the
 * process runs with see-also on: off by default since the PP1 revert
 * (2026-12-15), and a spawned hook has no other way to be told.
 */
import { TUNABLES } from "../src/core/recall/index.js";

(TUNABLES as { SEE_ALSO_NAMED_IDS: boolean }).SEE_ALSO_NAMED_IDS = true;
