/**
 * `@directive-run/core/batch`: a resolver's batching as a feature import
 * (F12). `resolvers: { load: { requirement: "LOAD", batch: batch({ windowMs:
 * 10 }), resolveBatch } }`; an enabled `batch:` that is not wrapped throws
 * featureMissing("batch") when the resolver is registered.
 */
export { batch } from "./api/batch.js";
export type { BatchFeature } from "./api/batch.js";
export type { BatchOff, BatchOption } from "./types/resolvers.js";
