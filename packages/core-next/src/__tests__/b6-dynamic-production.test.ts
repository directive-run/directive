/**
 * B6-8 in production: one of the six dynamic members on a system without
 * dynamic() throws E_FEATURE_MISSING with the code and the slot only, no
 * development text.
 */
import { describe, expect, it, vi } from "vitest";
import { FEATURE_MISSING } from "../api/missing.js";
import { createModule, createSystem } from "../api/system.js";

vi.mock("#is-development", () => ({ default: false }));

describe("production: the six without dynamic()", () => {
  it.each(["constraints", "resolvers", "effects", "derive"])(
    "system.%s throws the code and the slot",
    (member) => {
      const system: any = createSystem({
        module: createModule("m", {
          schema: { facts: {}, derivations: {}, events: {}, requirements: {} },
        } as never),
      } as never);
      for (const name of [
        "register",
        "assign",
        "unregister",
        "call",
        "isDynamic",
        "listDynamic",
      ]) {
        let error: any;
        try {
          system[member][name];
        } catch (e) {
          error = e;
        }
        expect(error.message, name).toBe(
          `[Directive] ${FEATURE_MISSING} dynamic`,
        );
        expect(error.code).toBe(FEATURE_MISSING);
        expect(error.feature).toBe("dynamic");
      }
      system.destroy();
    },
  );
});
