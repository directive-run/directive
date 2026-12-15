/**
 * This package's suite must run on core-next, the engine
 * `@directive-run/core` is. A resolution path that loaded core-v1's 1.35
 * source or a package's built `dist/` instead would keep the suite green by
 * not testing what ships (test-utils/engine-identity.ts).
 */

import { describe, expect, it } from "vitest";
import { engineIdentityProblems } from "../../../test-utils/engine-identity.js";

describe("engine identity", () => {
  it("runs on core-next, not core-v1's source or a build", async () => {
    expect(await engineIdentityProblems()).toEqual([]);
  });
});
