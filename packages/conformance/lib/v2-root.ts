/**
 * Temporary (RFC Q7): delete before the beta tag; replaced by codemod output in v2/tests.
 *
 * `@directive-run/core` on the `conformance:v2*` projects (vitest.config.ts
 * v2Alias): core-next's root, export for export, with `createSystem` given
 * every feature the engine provides (lib/v2-features.ts). `#directive-v2-root`
 * is aliased to core-next's real root file (source or dist) by the same config.
 */

// @ts-ignore resolved by the v2 projects' alias (vitest.config.ts)
import * as root from "#directive-v2-root";
import {
  loadV2Features,
  v2TargetFromEnv,
  withV2Features,
} from "./v2-features.js";

// @ts-ignore resolved by the v2 projects' alias (vitest.config.ts)
export * from "#directive-v2-root";

export const createSystem = withV2Features(
  (root as Record<string, any>).createSystem,
  await loadV2Features(v2TargetFromEnv()),
);
