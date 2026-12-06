/**
 * 1.35's `system.evict()` (RFC 0009, B1 at L5) and its start refusal, on
 * every system: with or without sources, evict ends the tick, runs each
 * attached source's onEvict when the sources part is installed (B6-6: it
 * comes with source() from "@directive-run/core/source"), then the engine's
 * destroyAsync. Without sources it is destroyAsync with a deadline, as in
 * 1.35, whose evict is on every system.
 *
 * The deadline is epoch milliseconds: one already past starts the work and
 * returns at once; otherwise the work races the time left, which alone goes
 * to a kernel-clock timer (RFC L5, C list).
 */

import isDevelopment from "#is-development";
import type { SystemPart } from "./core.js";
import type { SourcesFeature } from "./sources.js";

export const withEvict: SystemPart = (context) => {
  const { kernel, system, untick_, down_ } = context;
  let evicting = false;

  // 1.35's engine.start: refused, with a warning, while an eviction runs.
  const start = system.start as () => void;
  system.start = () => {
    if (evicting) {
      if (isDevelopment && !system.isRunning) {
        console.warn(
          "[Directive] system.start() called during evict() — ignored. Re-create the system after destroyAsync() resolves.",
        );
      }

      return;
    }
    start();
  };

  system.evict = async (deadline?: number): Promise<void> => {
    // The system wrapper ends the tick first, even when evict is refused.
    untick_();
    if (evicting || context.gone_) {
      return;
    }
    evicting = true;
    const build = () =>
      (async () => {
        await (
          kernel.features as { sources?: SourcesFeature }
        ).sources?.evict_();
        await down_();
      })().finally(() => {
        evicting = false;
      });
    if (deadline !== undefined && deadline - Date.now() <= 0) {
      build().catch(() => {});

      return;
    }
    const work = build();
    if (deadline === undefined) {
      await work;

      return;
    }
    const remaining = deadline - Date.now();
    work.catch(() => {});
    await Promise.race([
      work,
      new Promise<void>((resolve) =>
        kernel.clock.setTimeout(resolve, remaining),
      ),
    ]);
  };
};
