/**
 * System parts a plugin needs.
 *
 * A 2.0 system has only the parts its creator passed to `createSystem`. The
 * orchestrators build their own systems, so a caller has no way to pass a part
 * to them. A plugin that cannot work without a part declares it here, and each
 * orchestrator installs the declared parts when it builds its system. A part no
 * plugin declares is not installed.
 *
 * The key is registered (`Symbol.for`), so two copies of this package agree on
 * it. The property is non-enumerable, so listing or spreading the plugin does
 * not show it.
 *
 * @internal
 */

export const PLUGIN_PARTS: unique symbol = Symbol.for(
  "directive.ai.pluginParts",
) as never;

/** A part a plugin can declare. The PII guardrail's `meta()` is the only one. */
export type PluginPart = "meta";

/** Records on `plugin` the parts it needs, and returns the same object. */
export function declarePluginParts<P extends object>(
  plugin: P,
  parts: readonly PluginPart[],
): P {
  Object.defineProperty(plugin, PLUGIN_PARTS, {
    value: Object.freeze([...parts]),
  });

  return plugin;
}

/** Every part the given plugins declare. Values that are not plugins are skipped. */
export function pluginPartsNeeded(
  plugins: readonly unknown[],
): Set<PluginPart> {
  const needed = new Set<PluginPart>();
  for (const plugin of plugins) {
    if (plugin === null || typeof plugin !== "object") {
      continue;
    }
    const parts = (plugin as { [PLUGIN_PARTS]?: unknown })[PLUGIN_PARTS];
    if (!Array.isArray(parts)) {
      continue;
    }
    for (const part of parts) {
      if (part === "meta") {
        needed.add(part);
      }
    }
  }

  return needed;
}
