/**
 * `@directive-run/core/trace`: `system.trace` as a feature import (F4).
 * `createSystem({ module, trace: trace({ maxRuns: 50 }) })`; it brings
 * `inspect()` when the options lack it (Q6).
 */
export { trace } from "./api/trace.js";
export type { TraceFeature } from "./api/trace.js";
