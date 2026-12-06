// @ts-nocheck
import { describe, expect, it, vi } from "vitest";
import { useQuerySystem } from "../index";

// Note: Solid's onCleanup requires reactive context.
// We test the export exists and type shape.

function createMockSystem() {
  const system = {
    isRunning: true,
    start: vi.fn(),
    destroy: vi.fn(),
    queries: { user: { refetch: vi.fn() } },
    mutations: { update: { mutate: vi.fn() } },
  };

  return system;
}

describe("useQuerySystem (Solid)", () => {
  it("is exported as a function", () => {
    expect(useQuerySystem).toBeTypeOf("function");
  });

  it("mock system has expected shape", () => {
    const mock = createMockSystem();
    expect(mock.queries.user.refetch).toBeTypeOf("function");
    expect(mock.mutations.update.mutate).toBeTypeOf("function");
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
