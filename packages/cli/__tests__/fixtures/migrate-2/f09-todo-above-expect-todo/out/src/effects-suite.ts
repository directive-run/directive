import { expect, it } from "vitest";

declare const system: any;

it("rejects a ghost effect", () => {
  // TODO(directive-2): effects.assign needs dynamic() on the system it runs on; add `dynamic: dynamic()` from "@directive-run/core/dynamic" to that createSystem
  expect(() =>
    system.effects.assign("ghost", { deps: ["count"], run: () => undefined }),
  ).toThrow(/ghost/);
  // TODO(directive-2): effects.register needs dynamic() on the system it runs on; add `dynamic: dynamic()` from "@directive-run/core/dynamic" to that createSystem
  expect(() => {
    system.effects.register("dyn", { deps: ["count"], run: () => undefined });
  }).toThrow(/dyn/);
});
