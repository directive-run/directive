/**
 * Resolver Types - Type definitions for resolvers
 */

import type { BatchFeature } from "../api/batch.js";
import type { Facts, FactsSnapshot } from "./facts.js";
import type { DefinitionMeta } from "./meta.js";
import type { KeySelector } from "./predicate.js";
import type {
  InferRequirementPayload,
  InferRequirementsFromSchema,
  Requirement,
  RequirementKeyFn,
  RequirementsSchema,
} from "./requirements.js";
import type { Schema } from "./schema.js";

// ============================================================================
// Resolver Configuration Types
// ============================================================================

/**
 * Jitter strategy applied to the computed retry delay.
 *
 * Jitter spreads synchronized retries across a fleet of clients to
 * prevent thundering-herd against shared services (e.g. Rekor, ACME,
 * upstream APIs) when a regional outage causes every retry pass to
 * wake at the same multiple of the initial delay.
 *
 * - `"none"` (default): no jitter; delay is exactly the computed value.
 * - `"full"`: delay is uniformly distributed in `[0, computedDelay]`.
 *   AWS-style "full jitter" — best for thundering-herd protection
 *   against shared services at fleet scale.
 * - `"equal"`: delay is `computedDelay/2 + uniform[0, computedDelay/2]`.
 *   Bounds the worst-case wait while still spreading retries.
 * - `{ maxMs: number }`: adds `uniform[0, maxMs]` to the computed delay.
 *   Useful when bounded jitter is desired regardless of attempt number.
 *
 * Reference: https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/
 */
export type JitterStrategy = "none" | "full" | "equal" | { maxMs: number };

/**
 * Why a resolver attempt was aborted, surfaced to {@link RetryPolicy.shouldRetry}
 * so the policy can distinguish "retry on race-loss" from "fail loud on bug."
 *
 * - `"clobbered"` — an `abortOn`-listed fact was written by something
 *   outside the resolver between the resolver's baseline read and its
 *   next write (RFC 0003 optimistic-concurrency check). The retry is
 *   typically safe — the resolver re-reads the current value and tries
 *   again with fresh context.
 * - `"timeout"` — the resolver's `timeout` ms elapsed. Retrying may
 *   succeed if the underlying I/O was just slow; may fail again if the
 *   timeout is set too tight for the workload.
 * - `"cancelled"` — `system.stop()` was called, or external code aborted
 *   the resolver's `ctx.signal`. Retrying is almost always wrong — the
 *   cancellation was the caller's explicit intent.
 * - `"error"` — the resolver threw. Default for back-compat: any abort
 *   without a more specific reason maps here.
 *
 * Core has no supersession concept today; if a future package wants to
 * surface supersession, it can widen the union additively without
 * breaking back-compat.
 *
 * @public
 */
export type ResolverAbortReason =
  | "clobbered"
  | "timeout"
  | "cancelled"
  | "error";

/**
 * Context object passed as the optional third argument to
 * {@link RetryPolicy.shouldRetry}. Lets the policy decide based on WHY
 * the attempt failed — not just the thrown error.
 *
 * Two-argument `shouldRetry(error, attempt)` continues to work; the
 * context argument is additive. Existing callers see no behavior change.
 *
 * @public
 */
export interface ShouldRetryContext {
  /**
   * Why the attempt was aborted. Undefined when the engine couldn't
   * classify the cause (very rare — defaults to `"error"` in practice).
   */
  reason?: ResolverAbortReason;
  /**
   * Populated only when `reason === "clobbered"`. Names the `abortOn`
   * fact whose mid-flight change tripped the binding, plus the expected
   * baseline value and the actual current value. Useful for
   * `shouldRetry: (_, _, ctx) => ctx?.clobber?.fact === "cart.discount"`
   * patterns that only retry contention on specific facts.
   */
  clobber?: { fact: string; expected: unknown; actual: unknown };
}

/** Retry policy configuration */
export interface RetryPolicy {
  /** Maximum number of attempts */
  attempts: number;
  /** Backoff strategy */
  backoff: "none" | "linear" | "exponential";
  /** Initial delay in ms */
  initialDelay?: number;
  /** Maximum delay in ms */
  maxDelay?: number;
  /**
   * Jitter strategy applied to the computed delay before each retry.
   * Defaults to `"none"`. See {@link JitterStrategy} for options.
   *
   * Jitter is applied AFTER `maxDelay` clamping for `"full"` and `"equal"`
   * strategies (so the jittered range respects `maxDelay`). For
   * `{ maxMs }`, the additive jitter can push the final delay above
   * `maxDelay` by up to `maxMs` — this is intentional, since `maxMs` is
   * the operator's explicit upper bound on the jitter spread.
   */
  jitter?: JitterStrategy;
  /**
   * Optional predicate to decide whether to retry after an error.
   * Return `true` to retry, `false` to stop immediately.
   * If omitted, all errors are retried (up to `attempts`).
   *
   * The optional third `context` argument carries the abort reason and,
   * for clobbers, the fact + expected/actual values. Existing two-arg
   * callers continue to work — the third arg is undefined when omitted.
   *
   * @example Retry on contention, fail loud on bug
   * ```ts
   * shouldRetry: (err, attempt, ctx) => {
   *   if (ctx?.reason === "clobbered") return attempt < 5;
   *   if (ctx?.reason === "timeout") return attempt < 2;
   *   return false; // "error" / "cancelled" → don't retry
   * }
   * ```
   *
   * @param error - The error that occurred
   * @param attempt - The attempt number that just failed (1-based)
   * @param context - Optional abort context (added v1.23.0); undefined for callers that don't pass it
   */
  shouldRetry?: (
    error: Error,
    attempt: number,
    context?: ShouldRetryContext,
  ) => boolean;
}

/** Batch configuration */
export interface BatchConfig {
  /** Enable batching */
  enabled: boolean;
  /** Time window to collect requirements (ms) */
  windowMs: number;
  /** Maximum batch size. When reached, the batch flushes immediately instead of waiting for the timer. (default: unlimited) */
  maxSize?: number;
  /** Per-batch timeout in ms (overrides resolver timeout for batches) */
  timeoutMs?: number;
}

/** A resolver's batching left off: 1.35's `{ enabled: false, … }`. */
export interface BatchOff extends Partial<BatchConfig> {
  enabled: false;
}

/**
 * A resolver's `batch:` (B6-5, F12): `batch(config)` from
 * "@directive-run/core/batch"; `{ enabled: false }` or undefined is off. A
 * plain enabled config (1.35's `{ enabled: true, … }` or a `BatchConfig`
 * value) is a type error, as it throws featureMissing("batch") at runtime.
 */
export type BatchOption = BatchFeature | BatchOff | undefined;

/**
 * Result for a single item in a batch resolution.
 */
export interface BatchItemResult<T = unknown> {
  /** Whether this item succeeded */
  success: boolean;
  /** Error if the item failed */
  error?: Error;
  /** Optional result value if the item succeeded */
  value?: T;
}

/**
 * Results from batch resolution with per-item status.
 * The array order must match the order of requirements passed in.
 */
export type BatchResolveResults<T = unknown> = BatchItemResult<T>[];

/** Resolver context passed to resolve function */
export interface ResolverContext<S extends Schema = Schema> {
  readonly facts: Facts<S>;
  readonly signal: AbortSignal;
  /** Returns a read-only snapshot of the current facts state, useful for before/after comparisons inside resolvers. */
  readonly snapshot: () => FactsSnapshot<S>;
  /**
   * Mark this resolver's owning requirement(s) as eligible for re-evaluation
   * in the next reconciliation pass — even if the constraint that produced
   * them re-emits the same requirement ID.
   *
   * **Default behavior (no requeue):** When a resolver writes facts that
   * cause its owning constraint's `when` to re-evaluate to true with the
   * same requirement ID, Directive's diff logic recognizes the requirement
   * as unchanged and does NOT re-fire the resolver. This is intentional:
   * it prevents accidental infinite loops from resolvers that mutate facts
   * read by their own constraint.
   *
   * **When to use `requeue()`:** Explicit chained pipelines where the
   * resolver knowingly wants to be re-invoked with its updated facts (e.g.
   * a multi-step state machine where each step writes the next pendingAction
   * and requires the constraint to re-fire). Calling `requeue()` opts out of
   * the suppression for *this* invocation only — the next reconcile will
   * treat the still-emitted requirement as freshly added.
   *
   * **When NOT to use it:** Most resolvers. Prefer separate constraints
   * keyed on different `when` predicates, or split mutation kinds so each
   * step produces a distinct requirement ID.
   *
   * @example
   * ```typescript
   * resolve: async (req, ctx) => {
   *   if (ctx.facts.pendingAction?.kind === "first") {
   *     await doFirst();
   *     ctx.facts.pendingAction = { kind: "second" };
   *     ctx.requeue(); // re-fire the same constraint with updated state
   *     return;
   *   }
   *   await doSecond();
   *   ctx.facts.status = "done";
   * }
   * ```
   */
  readonly requeue: () => void;
}

// ============================================================================
// Resolver Definition Types
// ============================================================================

/** Single resolver definition (untyped - use TypedResolversDef for type safety) */
export interface ResolverDef<
  S extends Schema,
  R extends Requirement = Requirement,
> {
  /**
   * Requirement type to handle.
   * - String: matches `req.type` directly (e.g., `requirement: "FETCH_USER"`)
   * - Function: type guard predicate (e.g., `requirement: (req) => req.type === "FETCH_USER"`)
   */
  requirement: string | ((req: Requirement) => req is R);
  /**
   * Custom dedup key for the resolver. Either:
   * - a `RequirementKeyFn<R>` function, or
   * - a {@link KeySelector} array of requirement-payload field names:
   *   `key: ["type", "to"]` builds a stable dedup key from those fields.
   */
  key?: RequirementKeyFn<R> | KeySelector<R>;
  /** Retry policy */
  retry?: RetryPolicy;
  /** Timeout for resolver execution (ms) */
  timeout?: number;
  /** Batch configuration: batch() from "@directive-run/core/batch". Works with resolve() (individual fallback), resolveBatch(), or resolveBatchWithResults(). */
  batch?: BatchOption;
  /** Resolve function for single requirement */
  resolve?: (req: R, ctx: ResolverContext<S>) => Promise<void>;
  /**
   * Resolve function for batched requirements (all-or-nothing).
   * If this throws, all requirements in the batch fail.
   */
  resolveBatch?: (reqs: R[], ctx: ResolverContext<S>) => Promise<void>;
  /**
   * Resolve function for batched requirements with per-item results.
   * Use this when you need to handle partial failures.
   * The returned array must match the order of input requirements.
   *
   * @example
   * ```typescript
   * resolveBatchWithResults: async (reqs, ctx) => {
   *   return Promise.all(reqs.map(async (req) => {
   *     try {
   *       await processItem(req);
   *       return { success: true };
   *     } catch (error) {
   *       return { success: false, error };
   *     }
   *   }));
   * }
   * ```
   */
  resolveBatchWithResults?: (
    reqs: R[],
    ctx: ResolverContext<S>,
  ) => Promise<BatchResolveResults>;
  /** Optional metadata for debugging and devtools (never read on hot path). */
  meta?: DefinitionMeta;
}

/**
 * Inferred requirement type helper.
 * Constructs a requirement type from a requirements schema entry.
 *
 * @typeParam R - The requirements schema
 * @typeParam T - The requirement type key
 *
 * @example
 * ```typescript
 * const requirements = {
 *   FETCH_USER: { userId: t.string() },
 *   SEND_EMAIL: { to: t.string(), subject: t.string() },
 * };
 *
 * // InferredReq<typeof requirements, "FETCH_USER"> = { type: "FETCH_USER"; userId: string }
 * ```
 */
export type InferredReq<
  R extends RequirementsSchema,
  T extends keyof R & string,
> = { type: T } & InferRequirementPayload<R[T]>;

/**
 * Typed resolver for a specific requirement type.
 */
type TypedResolverForType<
  S extends Schema,
  R extends RequirementsSchema,
  T extends keyof R & string,
> = {
  /** Requirement type to handle */
  requirement: T;
  /** Custom key function for deduplication */
  key?: (req: InferredReq<R, T>) => string;
  /** Retry policy */
  retry?: RetryPolicy;
  /** Timeout for resolver execution (ms) */
  timeout?: number;
  /** Batch configuration: batch() from "@directive-run/core/batch" */
  batch?: BatchOption;
  /** Resolve function for single requirement */
  resolve?: (req: InferredReq<R, T>, ctx: ResolverContext<S>) => Promise<void>;
  /** Resolve function for batched requirements (all-or-nothing) */
  resolveBatch?: (
    reqs: InferredReq<R, T>[],
    ctx: ResolverContext<S>,
  ) => Promise<void>;
  /** Resolve function for batched requirements with per-item results */
  resolveBatchWithResults?: (
    reqs: InferredReq<R, T>[],
    ctx: ResolverContext<S>,
  ) => Promise<BatchResolveResults>;
};

/**
 * Union of all typed resolver configurations for all requirement types.
 * TypeScript narrows based on the `requirement` literal value.
 */
type AnyTypedResolver<S extends Schema, R extends RequirementsSchema> = {
  [T in keyof R & string]: TypedResolverForType<S, R, T>;
}[keyof R & string];

/** Map of resolver definitions */
export type ResolversDef<S extends Schema> = Record<
  string,
  ResolverDef<S, Requirement>
>;

/**
 * Map of typed resolver definitions (schema-based variant).
 * Each resolver uses `requirement: "TYPE"` with types inferred from the requirements schema.
 *
 * @internal Use `TypedResolversDef` from `types/module.ts` for the public module-based API.
 */
export type SchemaTypedResolversDef<
  S extends Schema,
  R extends RequirementsSchema,
> = Record<
  string,
  | AnyTypedResolver<S, R>
  | ResolverDef<S, Requirement & InferRequirementsFromSchema<R>>
>;

/** Resolver status */
export type ResolverStatus =
  | { state: "idle" }
  | { state: "pending"; requirementId: string; startedAt: number }
  | {
      state: "running";
      requirementId: string;
      startedAt: number;
      attempt: number;
    }
  | {
      state: "success";
      requirementId: string;
      completedAt: number;
      duration: number;
    }
  | {
      state: "error";
      requirementId: string;
      error: Error;
      failedAt: number;
      attempts: number;
    }
  | { state: "canceled"; requirementId: string; canceledAt: number };
