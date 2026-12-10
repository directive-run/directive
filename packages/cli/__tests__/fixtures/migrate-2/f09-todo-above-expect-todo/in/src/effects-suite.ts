import { expect, it } from "vitest";

declare const system: any;

it("rejects a ghost effect", () => {
  expect(() =>
    system.effects.assign("ghost", { deps: ["count"], run: () => undefined }),
  ).toThrow(/ghost/);
  expect(() => {
    system.effects.register("dyn", { deps: ["count"], run: () => undefined });
  }).toThrow(/dyn/);
});
