// @ts-nocheck
import { describe, expect, it } from "vitest";
import { effectScope } from "vue";
import { useQuerySystem } from "../index";

// Uses real createQuerySystem from @directive-run/query (workspace devDep)
// Tests verify hook lifecycle (start, destroy, stable ref), not query behavior

const config = {
  facts: { userId: "" },
  queries: {
    user: {
      key: (f) => (f.userId ? { userId: f.userId } : null),
      fetcher: async (p) => ({ id: p.userId, name: "Test" }),
    },
  },
};

describe("useQuerySystem (Vue)", () => {
  it("creates and returns a system from config", () => {
    const scope = effectScope();

    let result: unknown;
    scope.run(() => {
      result = useQuerySystem(config);
    });

    expect(result).toBeDefined();
    expect(result).toHaveProperty("facts");
    expect(result).toHaveProperty("start");
    expect(result).toHaveProperty("destroy");
    scope.stop();
  });

  it("starts system on creation", () => {
    const scope = effectScope();

    let result: any;
    scope.run(() => {
      result = useQuerySystem(config);
    });

    expect(result.isRunning).toBe(true);
    scope.stop();
  });

  it("destroys on scope dispose", () => {
    const scope = effectScope();

    let result: any;
    scope.run(() => {
      result = useQuerySystem(config);
    });

    expect(result.isRunning).toBe(true);
    scope.stop();
    expect(result.isRunning).toBe(false);
  });
});

// Last, after the hooks above have loaded query: under DIRECTIVE_ENGINE=v2,
// core, each subpath and the core query sees must all be core-next's
// (test-utils/engine-identity.ts). The path is built at run time so the
// package's typecheck (rootDir ./src) does not follow it.
it("ran on the engine DIRECTIVE_ENGINE names", async () => {
  // __dirname, not import.meta.url: under happy-dom that is not a file URL.
  const { join } = await import("node:path");
  const helper = join(__dirname, "../../../../test-utils/engine-identity.ts");
  const { engineIdentityProblems } = await import(/* @vite-ignore */ helper);
  expect(await engineIdentityProblems()).toEqual([]);
});
