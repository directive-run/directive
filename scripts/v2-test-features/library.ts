/**
 * Temporary (RFC Q7): delete before the beta tag; removed at the package split.
 *
 * `@directive-run/core` for the library files of packages/query and
 * packages/sources on core-next (owner, 2026-12-06: "Bridge now, wrap at
 * split (Recommended)"): core-next unchanged, except that `createModule` and
 * `createModuleFactory` wrap the definitions those packages build in
 * `source()` and `batch()` (defs.ts). Their `createSystem` stays core-next's
 * own, with no feature added. Never shipped.
 */

export * from "../../packages/core-next/src/index.js";
export { createModule, createModuleFactory } from "./defs.js";
