/**
 * Shared internal utilities for @directive-run/query.
 *
 * @internal Not part of the public API.
 * @module
 */

import { source } from "@directive-run/core/source";

/** Prefix for all internal query fact keys. Reserved — user facts must not start with `_q_`. */
export const PREFIX = "_q_";

/** Build a prefixed internal fact key. */
export function buildKey(name: string, suffix: string): string {
  return `${PREFIX}${name}_${suffix}`;
}

/** Build a query's internal event name, e.g. `_q_user_FOCUSED`. */
export function buildEvent(name: string, event: string): string {
  return `${PREFIX}${name}_${event}`;
}

/** The publish callback a source's `attach` receives. */
export type QueryPublish = (event: string, payload?: unknown) => void;

/**
 * A source definition as a query fragment builds it. Typed loosely, like the
 * other fragments, because it is merged into a module config the caller
 * types.
 */
export interface QuerySource {
  key?: (facts: Record<string, unknown>) => string | null;
  active?: (facts: Record<string, unknown>) => boolean;
  attach: (
    publish: QueryPublish,
    reportError: (error: unknown) => void,
    ctx?: { readonly key: string },
  ) => () => void;
}

/**
 * RFC Q11 (A): the package wraps its own source definitions. Every entry of a
 * `sources:` map a query builds goes through `source()` from
 * `@directive-run/core/source`, so a module built from it registers on 2.0
 * without the caller importing anything. `source()` is idempotent and keeps
 * the definition's own members, so an entry that is already wrapped (by the
 * caller, or by a fragment passed through `withQueries`) comes back as is.
 */
export function wrapSources(
  defs: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(defs)) {
    out[key] = source(defs[key] as Parameters<typeof source>[0]);
  }

  return out;
}

/** An event handler as a query fragment builds it. */
export type QueryEventHandler = (
  facts: Record<string, unknown>,
  event: Record<string, unknown>,
) => void;

/**
 * A source that publishes `event` whenever a browser event fires on the
 * document or the window – focus and reconnect. Where there is no DOM (a
 * server, a worker) it attaches as a no-op.
 *
 * The outside world arrives through a source and becomes facts in an event
 * handler; an effect only ever talks outward.
 */
export function domEventSource(
  target: "document" | "window",
  domEvent: string,
  event: string,
  when: () => boolean = () => true,
): QuerySource {
  return {
    attach: (publish) => {
      const host =
        target === "document"
          ? typeof document === "undefined"
            ? undefined
            : document
          : typeof window === "undefined"
            ? undefined
            : window;
      if (host === undefined) {
        return () => undefined;
      }
      const handler = () => {
        if (when()) {
          publish(event);
        }
      };
      host.addEventListener(domEvent, handler);

      return () => host.removeEventListener(domEvent, handler);
    },
  };
}

/** A source that publishes `event` every `ms` milliseconds while attached. */
export function intervalSource(
  ms: number,
  event: string,
): Pick<QuerySource, "attach"> {
  return {
    attach: (publish) => {
      const timer = setInterval(() => publish(event), ms);

      return () => clearInterval(timer);
    },
  };
}

/**
 * Property names that must never appear in a serialized cache key. If an
 * attacker can influence the shape of a key object, allowing one of these
 * through would let the resulting JSON string round-trip into a polluted
 * prototype on the next `JSON.parse` upstream.
 */
const BLOCKED_KEY_PROPS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Serialize a key object to a stable string for cache identity.
 * Sorts keys to ensure `{a:1, b:2}` and `{b:2, a:1}` produce the same string.
 * Uses `Object.create(null)` to prevent prototype pollution on the accumulator
 * and filters `__proto__` / `constructor` / `prototype` out of the input so a
 * serialized key cannot smuggle a polluting shape downstream.
 */
export function serializeKey(key: Record<string, unknown>): string {
  return JSON.stringify(
    Object.keys(key)
      .filter((k) => !BLOCKED_KEY_PROPS.has(k))
      .sort()
      .reduce(
        (acc, k) => {
          acc[k] = key[k];

          return acc;
        },
        Object.create(null) as Record<string, unknown>,
      ),
  );
}

/**
 * Deep equal with reference preservation. Returns the old reference if deeply equal,
 * preventing unnecessary re-renders in framework adapters.
 *
 * Only processes plain objects and arrays. Non-plain objects (Date, RegExp, Map, Set,
 * class instances) are always replaced with the new value.
 */
export function replaceEqualDeep(oldVal: unknown, newVal: unknown): unknown {
  if (Object.is(oldVal, newVal)) {
    return oldVal;
  }

  if (
    typeof oldVal !== "object" ||
    typeof newVal !== "object" ||
    oldVal === null ||
    newVal === null
  ) {
    return newVal;
  }

  // Non-plain objects (Date, RegExp, Map, Set, etc.) — always use new value
  const oldProto = Object.getPrototypeOf(oldVal);
  const newProto = Object.getPrototypeOf(newVal);
  if (
    (oldProto !== Object.prototype &&
      oldProto !== null &&
      !Array.isArray(oldVal)) ||
    (newProto !== Object.prototype &&
      newProto !== null &&
      !Array.isArray(newVal))
  ) {
    return newVal;
  }

  const oldArr = Array.isArray(oldVal);
  const newArr = Array.isArray(newVal);
  if (oldArr !== newArr) {
    return newVal;
  }

  if (oldArr && newArr) {
    const oldA = oldVal as unknown[];
    const newA = newVal as unknown[];
    if (oldA.length !== newA.length) {
      return newVal;
    }
    let same = true;
    const result = new Array(newA.length);
    for (let i = 0; i < newA.length; i++) {
      result[i] = replaceEqualDeep(oldA[i], newA[i]);
      if (result[i] !== oldA[i]) {
        same = false;
      }
    }

    return same ? oldVal : result;
  }

  const oldObj = oldVal as Record<string, unknown>;
  const newObj = newVal as Record<string, unknown>;
  const oldKeys = Object.keys(oldObj);
  const newKeys = Object.keys(newObj);
  if (oldKeys.length !== newKeys.length) {
    return newVal;
  }

  let same = true;
  const result: Record<string, unknown> = Object.create(null);
  for (const k of newKeys) {
    if (!(k in oldObj)) {
      return newVal;
    }
    result[k] = replaceEqualDeep(oldObj[k], newObj[k]);
    if (result[k] !== oldObj[k]) {
      same = false;
    }
  }

  return same ? oldVal : result;
}
