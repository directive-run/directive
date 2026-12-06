/**
 * Temporary (RFC Q7): delete before the beta tag; downstream tests move to the codemod's output.
 *
 * `@directive-run/core/testing` for downstream test files on core-next: as
 * `index.ts`, `createTestSystem` adds every feature the caller
 * did not pass. Never shipped.
 */

import { createTestSystem as createTestSystemV2 } from "../../packages/core-next/src/utils/testing.js";
import { withEveryFeature } from "./index.js";

export * from "../../packages/core-next/src/utils/testing.js";

export const createTestSystem = ((options: object) =>
  createTestSystemV2(
    withEveryFeature(options) as never,
  )) as typeof createTestSystemV2;
