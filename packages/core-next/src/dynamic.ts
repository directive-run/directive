/**
 * `@directive-run/core/dynamic`: dynamic definitions as a feature import
 * (F9). `createSystem({ module, dynamic: dynamic() })` gives `register`,
 * `assign`, `unregister`, `call`, `isDynamic` and `listDynamic` on
 * `system.constraints`, `resolvers`, `effects` and `derive`; without it each
 * throws featureMissing("dynamic") on use. `registerModule` and
 * `unregisterModule` stay on every system.
 */
export { dynamic } from "./api/dynamic.js";
export type { DynamicFeature } from "./api/dynamic.js";
