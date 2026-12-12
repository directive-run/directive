/**
 * `@directive-run/core/predicates`: the data forms as a feature import (F13).
 * `createSystem({ module, predicates: predicates() })` runs a constraint's
 * object `when`, an effect's object `on`, an event's `patch` and a
 * derivation's object `compute` as 1.35 does; without it each throws
 * featureMissing("predicates") when it registers. The predicate tools
 * (evaluatePredicate, validatePredicate, the compilers and the rest) stay
 * root exports.
 */
export { predicates } from "./api/predicate.js";
export type { PredicatesFeature } from "./api/predicate.js";
