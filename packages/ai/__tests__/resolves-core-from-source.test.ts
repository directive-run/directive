/**
 * A downstream package must be tested against core's SOURCE, not its build.
 *
 * `pnpm test` runs the suites without building, and a package import resolves
 * through `node_modules` to `dist/`. So a change to core was invisible to every
 * downstream suite until someone happened to rebuild — the packages a core
 * defect breaks were structurally unable to catch it. It surfaced only when a
 * reviewer's probe kept reporting behaviour that had already been fixed, while
 * the whole monorepo ran green.
 *
 * Identity is the test. With the alias in `vitest.config.ts` the specifier and
 * the 2.0 engine's source file (`packages/core-next/src`, published as
 * `@directive-run/core`) are the same module. Without it the specifier
 * resolves into `dist`, a different module, and identity fails; so does a
 * resolution to the 1.35 source in `packages/core`, which has no `hasFeature`.
 *
 * The root check uses `hasFeature`, not `createSystem`: the temporary v2 test
 * bridge (`vitest.engine.ts`) hands test files its own `createSystem` and
 * `createModule`, which add every part, and re-exports the rest of the root
 * from the same source file.
 *
 * It sits beside `src/` rather than inside it because reaching into another
 * package by relative path is what this package's own `tsconfig` refuses, and
 * should. Placing it here keeps the specifier resolving the way a consumer's
 * would — through this package's `node_modules` — which is the thing under
 * test.
 */

import { hasFeature as viaSpecifier } from "@directive-run/core";
import { history as historyViaSpecifier } from "@directive-run/core/history";
import { inspect as inspectViaSpecifier } from "@directive-run/core/inspect";
import { createAuditLedger as ledgerViaSpecifier } from "@directive-run/core/plugins";
import { describe, expect, it } from "vitest";
import { history as historyViaSource } from "../../core-next/src/history.js";
import { hasFeature as viaSource } from "../../core-next/src/index.js";
import { inspect as inspectViaSource } from "../../core-next/src/inspect.js";
import { createAuditLedger as ledgerViaSource } from "../../core-next/src/plugins/index.js";

describe("cross-package resolution", () => {
  it("resolves a package root to source", () => {
    expect(typeof viaSource).toBe("function");
    expect(viaSpecifier).toBe(viaSource);
  });

  it("resolves a package subpath to source", () => {
    // Subpaths are the half most likely to rot: the built layout does not
    // mirror the source layout, so the mapping is read from each package's
    // build config rather than guessed at.
    expect(ledgerViaSpecifier).toBe(ledgerViaSource);
  });

  it("resolves the feature entries the orchestrators import to source", () => {
    // ai imports history() and inspect() from their own entries; a stale
    // build of either would make every debug and metaContext test read the
    // wrong engine.
    expect(historyViaSpecifier).toBe(historyViaSource);
    expect(inspectViaSpecifier).toBe(inspectViaSource);
  });
});
