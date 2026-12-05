/**
 * Temporary (RFC Q7): delete before the beta tag; replaced by codemod output in v2/tests.
 *
 * `@directive-run/core/testing` on the `conformance:v2*` projects (vitest.config.ts
 * v2Alias): core-next's testing entry, export for export, with
 * `createTestSystem` given every feature the engine provides
 * (lib/v2-features.ts). `#directive-v2-testing` is aliased to core-next's
 * real testing file (source or dist) by the same config.
 */

// @ts-ignore resolved by the v2 projects' alias (vitest.config.ts)
import * as testing from "#directive-v2-testing";
import {
  loadV2Features,
  v2TargetFromEnv,
  withV2Features,
} from "./v2-features.js";

// @ts-ignore resolved by the v2 projects' alias (vitest.config.ts)
export * from "#directive-v2-testing";

export const createTestSystem = withV2Features(
  (testing as Record<string, any>).createTestSystem,
  await loadV2Features(v2TargetFromEnv()),
);
