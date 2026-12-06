/**
 * `@directive-run/core/source`: a module's sources as a feature import
 * (F11). `sources: { feed: source({ attach: (publish) => … }) }`; an entry
 * that is not wrapped throws featureMissing("source") when the module is
 * registered (createSystem or registerModule).
 */
export { source } from "./api/sources.js";
export type { SourceFeature } from "./api/sources.js";
export type { SourcesOption } from "./types/sources.js";
