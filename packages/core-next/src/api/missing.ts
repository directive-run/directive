/**
 * The error for a feature slot a system was built without (F16 of the
 * feature-imports RFC): reading `system.inspect` with no `inspect()` passed
 * to `createSystem`, or an entry (a plugin, a test helper) that needs a slot
 * the system lacks. The development text names the import to add; production
 * carries the code and the slot's name only.
 *
 * The error's `code` is stable: assert it, not the wording.
 */

import isDevelopment from "#is-development";

/** The `code` of every error `featureMissing` throws. */
export const FEATURE_MISSING = "E_FEATURE_MISSING";

/**
 * Throws the error for slot `name`: an Error with `code` and `feature`, and
 * `by` when an entry (`by`) needs the slot. `wrap`: a definition wrapper
 * (`batch: batch({…})`), whose text says to wrap the `name:` value, or each
 * `sources:` entry for `source` (`sources: { feed: source({…}) }`).
 */
export const featureMissing = (name: string, by?: string, wrap?: 1): never => {
  throw Object.assign(
    new Error(
      isDevelopment
        ? `[Directive] ${name} is not configured: ${wrap ? `wrap ${name === "source" ? "each `sources:` entry" : `the \`${name}:\` value`} in` : "pass"} ${name}() from "@directive-run/core/${name}"${wrap ? "" : " to createSystem"}${by ? ` (${by} needs it)` : ""}.`
        : `[Directive] ${FEATURE_MISSING} ${name}`,
    ),
    { code: FEATURE_MISSING, feature: name, by },
  );
};
