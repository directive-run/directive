/**
 * B6-1: `inspect` is an opt-in feature on core-next (`@directive-run/core/inspect`)
 * and does not exist on 1.35, where it is built in. These suites run on both
 * engines (`DIRECTIVE_ENGINE=v2` aliases core to core-next), so spread
 * `inspectFeature` into `createSystem` options: it carries `inspect()` where
 * the engine has the feature and nothing where it does not. Test-only.
 */
const v2 = process.env.DIRECTIVE_ENGINE === "v2";
const specifier = "@directive-run/core/inspect";

export const inspectFeature: Record<string, unknown> = v2
  ? {
      inspect: (
        (await import(/* @vite-ignore */ specifier)) as {
          inspect: () => unknown;
        }
      ).inspect(),
    }
  : {};
