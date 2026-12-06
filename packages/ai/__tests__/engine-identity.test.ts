/**
 * Under DIRECTIVE_ENGINE=v2 this package's suite must run on core-next.
 * ai-v2 in CI is a reporting job; a switch that silently ran 1.35 would
 * report green by not looking. On v1 (or unset) nothing is checked.
 */

import { describe, expect, it } from "vitest";
import { engineIdentityProblems } from "../../../test-utils/engine-identity.js";

describe("engine identity", () => {
  it("runs on the engine DIRECTIVE_ENGINE names", async () => {
    expect(await engineIdentityProblems()).toEqual([]);
  });
});
