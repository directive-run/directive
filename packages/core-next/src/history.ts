/**
 * `@directive-run/core/history`: `system.history` and
 * `system.onHistoryChange` as a feature import (F1).
 * `createSystem({ module, history: history({ maxSnapshots: 50 }) })`.
 */
export { history } from "./api/history.js";
export type { HistoryFeature } from "./api/history.js";
