/**
 * Temporary (RFC Q7): delete before the beta tag; replaced by codemod output in v2/tests.
 *
 * `@directive-run/core` on the `conformance:v2*` projects (vitest.config.ts
 * v2Alias): core-next's root, export for export, with `createSystem` given
 * every feature the engine provides, and `createModule` and
 * `createModuleFactory` wrapping a module's batched resolvers and sources
 * (lib/v2-features.ts). `#directive-v2-root`
 * is aliased to core-next's real root file (source or dist) by the same config.
 */

// @ts-ignore resolved by the v2 projects' alias (vitest.config.ts)
import * as root from "#directive-v2-root";
import {
  loadV2Features,
  v2TargetFromEnv,
  withV2Definitions,
  withV2Features,
} from "./v2-features.js";

// @ts-ignore resolved by the v2 projects' alias (vitest.config.ts)
export * from "#directive-v2-root";

const features = await loadV2Features(v2TargetFromEnv());

export const createSystem = withV2Features(
  (root as Record<string, any>).createSystem,
  features,
);

// B6-5, B6-6: definitions built here carry batch() and source().
export const createModule = withV2Definitions(
  (root as Record<string, any>).createModule,
  "createModule",
  features,
);

export const createModuleFactory = withV2Definitions(
  (root as Record<string, any>).createModuleFactory,
  "createModuleFactory",
  features,
);
