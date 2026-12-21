/**
 * Agent Orchestrator — constraint-driven agent execution with guardrails.
 *
 * Single-agent orchestrator backed by a Directive System with reactive state,
 * constraints, guardrails, streaming, approval workflow, and lifecycle hooks.
 */

import type {
  ModuleSchema,
  Plugin,
  Requirement,
  SingleModuleSystem,
  System,
} from "@directive-run/core";
import { createModule, hasFeature, t } from "@directive-run/core";
import { createSystem } from "@directive-run/core";
import {
  createCallbackPlugin,
  getBridgeFact,
  requirementGuard,
  setBridgeFact,
} from "@directive-run/core/adapter-utils";
import { history as historyFeature } from "@directive-run/core/history";
import { inspect as inspectFeature } from "@directive-run/core/inspect";
import { meta as metaFeature } from "@directive-run/core/meta";
import type { CircuitBreaker } from "@directive-run/core/plugins";
import { tokensForBudget } from "./agent-utils.js";
import type { AgentMemory } from "./memory.js";
import { formatSystemMeta } from "./meta-context.js";
import { pluginPartsNeeded } from "./plugin-parts.js";
import {
  ChunkBuffer,
  type StreamChunk as StreamChunkBase,
  type StreamRestartReason,
  type TokenSink,
  reportIfRunnerIgnoredOnToken,
  sliceTailByCodePoint,
} from "./streaming.js";

import type {
  AgentLike,
  AgentRetryConfig,
  AgentRunner,
  ApprovalRequest,
  GuardrailFn,
  GuardrailsConfig,
  InputGuardrailData,
  NamedGuardrail,
  OrchestratorConstraint,
  OrchestratorLifecycleHooks,
  OrchestratorResolver,
  OrchestratorState,
  OutputGuardrailData,
  RejectedRequest,
  RerouteEvent,
  RunOptions,
  RunResult,
  SelfHealingConfig,
} from "./types.js";

import {
  APPROVAL_KEY,
  BREAKPOINT_KEY,
  GuardrailError,
  orchestratorBridgeSchema,
} from "./types.js";

import {
  type DebugTimeline,
  createDebugTimeline,
  createDebugTimelinePlugin,
  timelineTokenCounts,
} from "./debug-timeline.js";

import {
  executeAgentWithRetry,
  executeGuardrailWithRetry,
  normalizeGuardrail,
} from "./guardrail-utils.js";

import {
  convertOrchestratorConstraints,
  convertOrchestratorResolvers,
  getAgentState,
  getApprovalState,
  getBreakpointState,
  getConversation,
  getOrchestratorState,
  getToolCalls,
  setAgentState,
  setApprovalState,
  setBreakpointState,
  setConversation,
  setToolCalls,
} from "./orchestrator-bridge.js";

import type {
  BreakpointConfig,
  BreakpointContext,
  BreakpointModifications,
  BreakpointRequest,
} from "./breakpoints.js";
import {
  MAX_BREAKPOINT_HISTORY,
  createBreakpointId,
  matchBreakpoint,
} from "./breakpoints.js";
import {
  type Checkpoint,
  type CheckpointStore,
  createCheckpointId,
  validateCheckpoint,
} from "./checkpoint.js";
import {
  type SafeParseable,
  withStructuredOutput,
} from "./structured-output.js";

// Bridge accessors and constraint/resolver converters imported from orchestrator-bridge.ts

/** Maximum conversation messages retained (FIFO eviction) */
const MAX_CONVERSATION_MESSAGES = 500;
/** Maximum tool calls retained (FIFO eviction) */
const MAX_TOOL_CALLS = 200;

/** Built-in pause requirement type */
interface PauseBudgetExceededReq extends Requirement {
  type: "__PAUSE_BUDGET_EXCEEDED";
}

// ============================================================================
// Exported Types
// ============================================================================

// — one-shot deprecation warning for the v1.18.0 `mode` field
// on `LiveContextOptions`. Module-scope so the warning fires once per
// process, not per `runStream` call.
let deprecatedModeWarned = false;

/** Orchestrator options */
export interface OrchestratorOptions<F extends Record<string, unknown>> {
  /** Function to run an agent */
  runner: AgentRunner;
  /**
   * Schema for custom facts tracked in the orchestrator's Directive System.
   * @example
   * ```typescript
   * import { t } from '@directive-run/core';
   * const orchestrator = createAgentOrchestrator({
   *   factsSchema: { confidence: t.number(), category: t.string() },
   *   // ...
   * });
   * ```
   */
  factsSchema?: Record<string, { _type: unknown; _validators: [] }>;
  /** Initialize additional facts */
  init?: (facts: F & OrchestratorState) => void;
  /** Constraints for orchestration */
  constraints?: Record<string, OrchestratorConstraint<F>>;
  /** Resolvers for orchestration */
  resolvers?: Record<string, OrchestratorResolver<F, Requirement>>;
  /** Guardrails */
  guardrails?: GuardrailsConfig;
  /** Callback for approval requests */
  onApprovalRequest?: (request: ApprovalRequest) => void;
  /**
   * Auto-approve tool calls
   * @default true
   */
  autoApproveToolCalls?: boolean;
  /**
   * Maximum token budget across all agent runs.
   *
   * When exceeded, agents are automatically paused with status "paused".
   * Check `facts.agent.tokenUsage` to see current usage.
   *
   * For more sophisticated cost management (per-user budgets, tiered pricing,
   * cost alerts), see the Cost Management section in the documentation.
   *
   * @example
   * ```typescript
   * const orchestrator = createAgentOrchestrator({
   *   maxTokenBudget: 10000, // Pause after 10K tokens
   * });
   *
   * // Check if paused due to budget
   * if (orchestrator.facts.agent.status === 'paused') {
   *   console.log('Budget exceeded:', orchestrator.facts.agent.tokenUsage);
   * }
   * ```
   */
  maxTokenBudget?: number;
  /** Fires when token usage reaches this percentage of maxTokenBudget (0-1). @default 0.8 */
  budgetWarningThreshold?: number;
  /** Callback when budget warning threshold is reached */
  onBudgetWarning?: (event: {
    currentTokens: number;
    maxBudget: number;
    percentage: number;
  }) => void;
  /**
   * Optional reservation hint for the budget pre-flight check. When set
   * (number or per-call callback), the orchestrator reserves that many
   * tokens for each in-flight call so concurrent runs cannot collectively
   * overshoot `maxTokenBudget`. Without this, the pre-flight only catches
   * the "already over" case — N concurrent runs can each individually
   * read `tokenUsage = 0` and overshoot together (TOCTOU).
   *
   * - `undefined` (default): pre-flight only checks the already-over
   *   condition. Concurrent runs may still collectively overshoot.
   * - `number`: reserve this many tokens per call (typical small-agent
   *   ceiling is 2000–8000).
   * - `(input, agent) => number`: per-call estimate.
   *
   * @example
   * ```ts
   * createAgentOrchestrator({
   *   maxTokenBudget: 100_000,
   *   budgetEstimateTokens: 5_000, // conservative reservation per call
   * });
   * ```
   */
  budgetEstimateTokens?: number | ((input: string, agent: AgentLike) => number);
  /**
   * Controls how `circuitBreaker` composes with `agentRetry`.
   *
   * Prior to v1.21, the orchestrator wrapped the entire retry loop in
   * one `circuitBreaker.execute(...)` call — `attempts: 3` +
   * `failureThreshold: 5` required 15 real upstream failures before the
   * breaker opened. That's the retry-storm anti-pattern: a transient
   * provider outage cost roughly `attempts × failureThreshold` calls
   * before any protection kicked in.
   *
   * The new default (`false`) routes each retry attempt through the
   * breaker individually. Each failed attempt counts toward
   * `failureThreshold`; if the breaker opens partway through retries,
   * the remaining attempts short-circuit and the orchestrator surfaces
   * the breaker's open-circuit error to the caller. This is the
   * correct semantic under sustained upstream failure.
   *
   * Set to `true` for the legacy behavior (one breaker call per
   * top-level run, retries hidden from the breaker).
   *
   * @default false
   */
  retryInsideCircuit?: boolean;
  /** Plugins */
  plugins?: Plugin[];
  /**
   * Enable debugging — `true` for default debug, or config object for advanced options
   * @default false
   */
  debug?: boolean | import("./types.js").OrchestratorDebugConfig;
  /**
   * Approval timeout in milliseconds
   * @default 300000 (5 minutes)
   */
  approvalTimeoutMs?: number;
  /** Retry configuration for agent runs (no retries if not specified) */
  agentRetry?: AgentRetryConfig;
  /** Lifecycle hooks for observability */
  hooks?: OrchestratorLifecycleHooks;
  /**
   * Optional memory instance. When provided, context messages are auto-injected
   * into agent instructions before each run, and result messages are auto-stored.
   */
  memory?: AgentMemory;
  /**
   * Optional circuit breaker. Wraps every run() call.
   * When OPEN, throws CircuitBreakerOpenError instead of calling the agent.
   */
  circuitBreaker?: CircuitBreaker;
  /** Self-healing configuration for automatic fallback */
  selfHealing?: SelfHealingConfig;
  /**
   * Default schema for structured output. When set, agent output is parsed and
   * validated against this schema with automatic retry on failure.
   * Any Zod-compatible schema (anything with `safeParse`) works.
   */
  outputSchema?: SafeParseable<unknown>;
  /**
   * Max retries for structured output parsing.
   * @default 2
   */
  maxSchemaRetries?: number;
  /** Optional checkpoint store for save/restore workflow state. */
  checkpointStore?: CheckpointStore;
  /**
   * Breakpoint configurations for human-in-the-loop pause points.
   * Zero overhead when empty — guard checks at each insertion point.
   */
  breakpoints?: BreakpointConfig[];
  /** Callback fired when a breakpoint is hit and waiting for resolution. */
  onBreakpoint?: (request: BreakpointRequest) => void;
  /**
   * Timeout for breakpoint resolution in milliseconds.
   * @default 300000 (5 minutes)
   */
  breakpointTimeoutMs?: number;
  /**
   * Include system meta in agent instructions for structured LLM reasoning.
   * When true, constraint labels, resolver descriptions, fact annotations,
   * and module metadata are injected into the agent's system prompt.
   * @default false
   */
  metaContext?: boolean;
}

/**
 * What one live stream is doing right now.
 *
 * A stalled stream looks identical from outside the library to a slow one, and
 * the difference is the whole diagnosis: a consumer that stopped pulling shows
 * a buffer filling and chunks being dropped, while a provider that stopped
 * sending shows a buffer at zero and no first token. Reading these is free —
 * every figure is a counter the stream already keeps.
 */
export interface StreamStats {
  /** Chunks buffered and not yet read by the consumer. */
  bufferedChunks: number;
  /** Chunks the buffer refused or evicted because the consumer fell behind. */
  droppedChunks: number;
  /**
   * Milliseconds from the start of the run to the first `token` chunk, or
   * `undefined` when none has been emitted yet. A stream stuck here has not
   * heard from the provider.
   */
  timeToFirstTokenMs?: number;
  /** `token` chunks emitted for the current generation. */
  deltaCount: number;
  /**
   * Which generation is being assembled. 1 until the first restart, and 1 for
   * the whole run when deltas were not requested — without them nothing is
   * part-rendered and there is no boundary to draw.
   */
  generation: number;
  /**
   * How many times the runner was re-invoked and replayed the response — an
   * agent retry, a schema retry, a fallback, a reroute. Rising steadily means
   * spend is a multiple of what the call count suggests.
   *
   * Counted whether or not deltas were requested, unlike {@link generation}.
   */
  restarts: number;
  /** Whether the stream has reached a terminal chunk. */
  closed: boolean;
}

/** Streaming run result from orchestrator */
export interface OrchestratorStreamResult<T = unknown> {
  /** Async iterator for streaming chunks */
  stream: AsyncIterable<OrchestratorStreamChunk>;
  /** Promise that resolves to the final result */
  result: Promise<RunResult<T>>;
  /** Abort the stream */
  abort: () => void;
  /** A reading of this stream's progress, for diagnosing a stall. */
  getStats: () => StreamStats;
  /**
   * RFC 0005: cancel the in-flight generation but keep the
   * `liveContext` subscription attached. Distinct from `abort()`:
   * `abort` tears the AsyncIterable down AND detaches liveContext;
   * `interrupt` cancels the LLM run but leaves the orchestrator's
   * fact subscriptions alive so the next caller-driven prompt
   * continues against fresh facts. The optional `reason` lands on
   * the emitted `interrupted` chunk.
   */
  interrupt: (reason?: string) => void;
}

/** Stream chunk types for orchestrator — extends StreamChunk with approval events */
export type OrchestratorStreamChunk =
  | StreamChunkBase
  | { type: "approval_required"; requestId: string; toolName: string }
  | { type: "approval_resolved"; requestId: string; approved: boolean }
  /**
   * RFC 0005: a `liveContext`-watched fact changed. Carries the keys
   * whose values changed in this batch so the consumer can decide
   * whether to re-render the system prompt mid-stream. Always emitted
   * when `notifyOn: "all-changes"`; emitted only for keys whose
   * change `interruptWhen` returned `true` for when `notifyOn:
   * "interrupt-only"` (the default).
   */
  | { type: "context_updated"; changedKeys: readonly string[] }
  /**
   * RFC 0005: `liveContext.interruptWhen` returned `true` for at
   * least one changed key. The orchestrator aborted the in-flight
   * LLM run and emits this chunk with the partial output captured
   * up to the abort point. The consumer is responsible for
   * re-prompting via a fresh `runStream` call against the still-live
   * liveContext subscription (or for fully tearing the run down via
   * `result.abort()`). A follow-up RFC will add automatic re-invocation
   * once the design is settled.
   */
  | {
      type: "interrupted";
      reason: string;
      partialOutput: string;
      changedKeys: readonly string[];
    };

/**
 * RFC 0005: live-context options for `runStream`. Wires a Directive
 * system's fact subscriptions into the in-flight LLM run so the
 * agent's view of the world stays in sync with reality.
 *
 * @example Market dashboard agent reacting to price ticks
 * ```ts
 * const result = orchestrator.runStream(agent, "Summarize current state", {
 *   liveContext: {
 *     system: marketSystem,
 *     keys: ["lastPrice"],
 *     interruptWhen: (facts) => Math.abs(facts.lastPrice - facts.openPrice) > 5,
 *   },
 * });
 * ```
 */
export interface LiveContextOptions<
  F extends Record<string, unknown> = Record<string, unknown>,
> {
  /** The Directive system whose facts feed the agent. */
  system: System<any>;
  /**
   * Fact keys to watch. The orchestrator subscribes to fact-change
   * notifications keyed on these names. Other facts change without
   * notifying the agent — keep this list tight to bound work.
   */
  keys: readonly (keyof F & string)[];
  /**
   * Predicate run on every batch of fact changes that touches a
   * watched key. Return `true` to interrupt the in-flight LLM run.
   * Receives the FULL fact snapshot + the array of changed keys so
   * the predicate can look at correlations (price + volume, headSha +
   * prState, etc.). Optional — defaults to `() => true` (interrupt
   * on every watched-key change).
   */
  interruptWhen?: (facts: F, changedKeys: readonly string[]) => boolean;
  /**
   * @deprecated The `mode` field has no behavior in 1.x — the 1.18
   * landing ships a single behavior (abort the LLM run, emit an
   * `interrupted` chunk, hand control back to the caller; the caller
   * re-prompts via a fresh `runStream` or tears down via `abort()`).
   * The field was briefly added in 1.18.0 with two declared values
   * (`"inject-system-message"` and `"restart"`) but the orchestrator
   * never read it, so neither value did what its name implied.
   * Setting this field is a no-op at runtime and the orchestrator
   * emits a one-shot dev-mode warning when it's set to a non-default
   * value. The follow-up RFC for automatic re-prompt semantics will
   * re-introduce the field alongside an impl that actually reads it;
   * until then this slot is kept solely for source-compat with v1.18
   * call sites — pass nothing or remove the field for current
   * abort-and-emit behavior.
   */
  mode?: "inject-system-message" | "restart";
  /**
   * `"all-changes"` emits `context_updated` for every watched-key
   * batch (so the consumer can render a sidebar of fact deltas).
   * `"interrupt-only"` (default) emits only for changes that hit
   * `interruptWhen === true`. Choose the noisier variant when
   * you want a live view; choose the default when you only care
   * about the interruption moments.
   */
  notifyOn?: "all-changes" | "interrupt-only";
  /**
   * Optional hook fired on every watched-key change AFTER the
   * `interruptWhen` predicate runs but BEFORE the chunk emits.
   * Useful for logging / instrumentation that should fire regardless
   * of `notifyOn`.
   */
  onContextUpdate?: (changedKeys: readonly string[]) => void;
}

/** Per-call options for run() */
export interface RunCallOptions {
  /** Override output guardrails for this call only. Set to [] to skip. */
  outputGuardrails?: Array<
    GuardrailFn<OutputGuardrailData> | NamedGuardrail<OutputGuardrailData>
  >;
  /** Override input guardrails for this call only. Set to [] to skip. */
  inputGuardrails?: Array<
    GuardrailFn<InputGuardrailData> | NamedGuardrail<InputGuardrailData>
  >;
  /** Signal for abort */
  signal?: AbortSignal;
  /** Override structured output schema for this call. Set to `null` to opt out. */
  outputSchema?: SafeParseable<unknown> | null;
  /** Override max schema retries for this call. */
  maxSchemaRetries?: number;
  /**
   * Request per-delta streaming for this call. Deltas arrive here as the
   * provider produces them while `run` still resolves to one complete
   * {@link RunResult} – a caller who wants both does not have to reach for
   * `runStream`.
   *
   * This is a request, not a guarantee: a runner that cannot stream ignores it
   * and the run behaves exactly as it does today. Every runner wrapper
   * forwards the option verbatim, so it survives `withRetry`, `withBudget`,
   * `withFallback`, model selection and structured output.
   *
   * Annotated `=> void` to match {@link RunOptions.onToken} – TypeScript lets a
   * callback typed `=> void` return anything, so `(token) => buffer.push(token)`
   * and an async callback are both assignable, and the promise is awaited
   * either way.
   */
  onToken?: (token: string) => void;
  /**
   * Called when something re-invokes the runner and the response starts over –
   * an agent retry, a structured-output schema retry, or a wrapper falling back
   * to another provider. Everything delivered through {@link RunCallOptions.onToken}
   * so far is void.
   *
   * `runStream` reports the same boundary as a `stream_restart` chunk. This is
   * the channel for callers who took the documented shortcut of `run` with
   * `onToken` instead.
   */
  onStreamRestart?: (reason: StreamRestartReason) => void;
}

/** Orchestrator instance */
export interface AgentOrchestrator<F extends Record<string, unknown>> {
  system: System<any>;
  facts: F & OrchestratorState;
  /** Run an agent with guardrails. Pass options to override guardrails per-call. */
  run<T>(
    agent: AgentLike,
    input: string,
    options?: RunCallOptions,
  ): Promise<RunResult<T>>;
  /**
   * Run an agent with streaming support.
   * Returns an async iterator for chunks and a promise for the final result.
   *
   * @example
   * ```typescript
   * const { stream, result, abort } = orchestrator.runStream(agent, input);
   *
   * for await (const chunk of stream) {
   *   if (chunk.type === 'token') process.stdout.write(chunk.data);
   *   if (chunk.type === 'approval_required') showApprovalDialog(chunk);
   *   if (chunk.type === 'guardrail_triggered') handleGuardrail(chunk);
   * }
   *
   * const finalResult = await result;
   * ```
   *
   * @example Real per-delta streaming
   * ```typescript
   * // `runStream` emits one token chunk per completed message by default;
   * // pass `deltas: true`, or an `onToken` callback, to get one chunk per
   * // provider delta.
   * const { stream } = orchestrator.runStream(agent, input, { deltas: true });
   * ```
   */
  runStream<T>(
    agent: AgentLike,
    input: string,
    options?: {
      signal?: AbortSignal;
      /**
       * Request per-delta `token` chunks on the stream.
       *
       * `runStream` emits one token chunk per completed message by default;
       * pass `deltas: true`, or an `onToken` callback, to get one chunk per
       * provider delta. Supplying `onToken` implies `deltas: true`, so nothing
       * that works today changes.
       *
       * Retry, guardrails, tool-call approval, breakpoints, memory and the
       * facts bridge all still apply: this is an option travelling the path
       * the orchestrator already uses, not a substituted runner. When the
       * runner is re-invoked – agent retry, structured-output schema retry, or
       * a self-healing reroute – a `stream_restart` chunk marks the boundary.
       *
       * @default false
       */
      deltas?: boolean;
      /**
       * Receive each provider delta as it arrives, in addition to the per-delta
       * `token` chunks it turns on. Implies {@link deltas} – a caller who only
       * wants the chunks should pass `deltas: true` instead of a no-op
       * callback.
       *
       * The callback is awaited, so returning a promise applies real
       * backpressure: the adapter will not read the next chunk off the wire
       * until it settles.
       *
       * Annotated `=> void` to match {@link RunOptions.onToken}.
       */
      onToken?: (token: string) => void;
      /**
       * RFC 0005: bind the in-flight LLM run to a Directive system's
       * facts. When a watched fact changes, the orchestrator emits a
       * `context_updated` chunk; when `interruptWhen` returns `true`,
       * the LLM run is aborted and an `interrupted` chunk lands on
       * the stream. The companion `createFactPIIGuardrail` plugin
       * MUST be wired on the same system when watched facts may
       * carry PII — `liveContext` expands the source → fact → prompt
       * bypass surface into mid-stream context updates.
       */
      liveContext?: LiveContextOptions<F & OrchestratorState>;
    },
  ): OrchestratorStreamResult<T>;
  /** Approve a pending request */
  approve(requestId: string): void;
  /** Reject a pending request */
  reject(requestId: string, reason?: string): void;
  /** Pause all agents */
  pause(): void;
  /** Resume agents */
  resume(): void;
  /** Reset conversation state */
  reset(): void;
  /** Total tokens consumed across all agent runs */
  readonly totalTokens: number;
  /** Debug timeline (null when debug is false) */
  readonly timeline: DebugTimeline | null;
  /** Wait until agent is idle. Resolves immediately if already idle. */
  waitForIdle(timeoutMs?: number): Promise<void>;
  /** Create a checkpoint of the current orchestrator state. Only valid when agent is not running. */
  checkpoint(options?: { label?: string }): Promise<Checkpoint>;
  /** Restore orchestrator state from a checkpoint. */
  restore(
    checkpoint: Checkpoint,
    options?: { restoreTimeline?: boolean },
  ): void;
  /** Resume a pending breakpoint, optionally with input modifications. */
  resumeBreakpoint(id: string, modifications?: BreakpointModifications): void;
  /** Cancel a pending breakpoint with optional reason. */
  cancelBreakpoint(id: string, reason?: string): void;
  /** Get all currently pending breakpoint requests. */
  getPendingBreakpoints(): BreakpointRequest[];
  /**
   * How many streams handed out by `runStream` are still open.
   *
   * A number that only rises is the signature of consumers abandoning streams
   * without aborting them: each one holds a provider request open and keeps
   * accruing spend. `destroy()` is what closes them all.
   */
  getActiveStreamCount(): number;
  /** Destroy the orchestrator, releasing all resources. */
  destroy(): void;
}

// ============================================================================
// Main Factory
// ============================================================================

/**
 * Create a constraint-driven agent orchestrator backed by a Directive System.
 *
 * Wraps a single agent runner with reactive state, guardrails, streaming,
 * approval workflows, breakpoints, structured output, and lifecycle hooks.
 * Constraints and resolvers let you declaratively control agent behavior
 * based on runtime facts.
 *
 * @param options - Orchestrator configuration including runner, guardrails, constraints, and plugins.
 * @returns An {@link AgentOrchestrator} instance with `run`, `runStream`, `approve`/`reject`, and checkpoint APIs.
 *
 * @example
 * ```typescript
 * import { run as runner } from '@openai/agents';
 *
 * const orchestrator = createAgentOrchestrator({
 *   runner,
 *   constraints: {
 *     escalateToExpert: {
 *       when: (facts) => facts.agent.output?.confidence < 0.7,
 *       require: (facts) => ({
 *         type: 'RUN_EXPERT_AGENT',
 *         query: facts.agent.input,
 *       }),
 *     },
 *     budgetExceeded: {
 *       when: (facts) => facts.agent.tokenUsage > 10000,
 *       require: { type: 'PAUSE_AGENTS' },
 *     },
 *   },
 *   guardrails: {
 *     input: [
 *       async (data) => {
 *         const hasPII = (await detectPII(data.input)).detected;
 *         return { passed: !hasPII, reason: hasPII ? 'Contains PII' : undefined };
 *       },
 *     ],
 *     output: [
 *       async (data) => {
 *         const isToxic = await checkToxicity(data.output);
 *         return { passed: !isToxic, reason: isToxic ? 'Toxic content' : undefined };
 *       },
 *     ],
 *   },
 * });
 *
 * // Run with guardrails and constraint-driven orchestration
 * const result = await orchestrator.run(myAgent, 'Hello, can you help me?');
 * ```
 *
 * @throws If autoApproveToolCalls is false but no onApprovalRequest callback is provided
 * @public
 */
export function createAgentOrchestrator<
  F extends Record<string, unknown> = Record<string, never>,
>(options: OrchestratorOptions<F>): AgentOrchestrator<F> {
  const {
    runner,
    factsSchema = {},
    init,
    constraints = {},
    resolvers = {},
    guardrails = {},
    onApprovalRequest,
    autoApproveToolCalls = true,
    maxTokenBudget,
    budgetWarningThreshold = 0.8,
    onBudgetWarning,
    budgetEstimateTokens,
    retryInsideCircuit = false,
    plugins = [],
    debug: rawDebug = false,
    approvalTimeoutMs = 300000,
    agentRetry,
    hooks = {},
    memory,
    circuitBreaker,
    selfHealing,
    outputSchema,
    maxSchemaRetries,
    checkpointStore,
    breakpoints,
    onBreakpoint,
    breakpointTimeoutMs,
  } = options;

  // Normalize debug config
  const debug = typeof rawDebug === "object" ? true : !!rawDebug;
  const MAX_VERBOSE_LENGTH = 5000;

  // Warn if selfHealing is configured without circuitBreaker (selfHealing only triggers in CB error path)
  if (debug && selfHealing && !circuitBreaker) {
    console.warn(
      "[Directive] selfHealing config has no effect without a circuitBreaker — " +
        "fallback behavior requires the circuit breaker to detect failures.",
    );
  }

  // Validate budget warning threshold
  if (budgetWarningThreshold < 0 || budgetWarningThreshold > 1) {
    throw new Error(
      `[Directive Orchestrator] budgetWarningThreshold must be between 0 and 1, got ${budgetWarningThreshold}`,
    );
  }

  // Enforce approval workflow configuration - require either auto-approve or callback
  if (!autoApproveToolCalls && !onApprovalRequest) {
    throw new Error(
      "[Directive] Invalid approval configuration: autoApproveToolCalls is false but no onApprovalRequest callback provided. " +
        "Tool calls would wait for approval indefinitely. Either:\n" +
        "  - Set autoApproveToolCalls: true to auto-approve all tool calls\n" +
        "  - Provide an onApprovalRequest callback to handle approvals programmatically",
    );
  }

  /** Safe hook caller — user-provided hooks must never crash the orchestrator */
  function fireHook<K extends keyof OrchestratorLifecycleHooks>(
    name: K,
    event: Parameters<NonNullable<OrchestratorLifecycleHooks[K]>>[0],
  ): void {
    try {
      (hooks[name] as ((e: typeof event) => void) | undefined)?.(event);
    } catch (hookError) {
      if (debug) {
        console.debug(`[Directive] hooks.${name} threw:`, hookError);
      }
    }
  }

  // Dev-mode: validate that user-provided facts keys don't collide with bridge state keys
  const RESERVED_ORCHESTRATOR_KEYS = [
    "agent",
    "approval",
    "conversation",
    "toolCalls",
  ];
  for (const key of Object.keys(factsSchema)) {
    if (RESERVED_ORCHESTRATOR_KEYS.includes(key)) {
      throw new Error(
        `[Directive] Facts schema key "${key}" conflicts with orchestrator state. Reserved keys: ${RESERVED_ORCHESTRATOR_KEYS.join(", ")}. Rename your fact to avoid the collision.`,
      );
    }
  }

  // Build schema by combining bridge schema with user-provided schema
  const combinedSchema = {
    facts: {
      ...orchestratorBridgeSchema.facts,
      ...factsSchema,
      __budgetWarningFired: t.boolean(),
    },
    derivations: {},
    events: {},
    requirements: {},
  } satisfies ModuleSchema;

  // Forward declaration for runAgentWithGuardrails (used in resolver converter)
  // biome-ignore lint/style/useConst: forward declaration, assigned later
  let runAgentWithGuardrailsFn: <T>(
    agent: AgentLike,
    input: string,
    currentFacts: F & OrchestratorState,
    opts?: RunOptions,
    callOptions?: RunCallOptions,
  ) => Promise<RunResult<T>>;

  // Forward declaration for system (used in resolver converter)
  // biome-ignore lint/style/useConst: forward declaration, assigned later
  let system: SingleModuleSystem<any>;

  // Convert user constraints
  const directiveConstraints: Record<string, any> =
    convertOrchestratorConstraints<F>(constraints);

  // Add built-in budget limit constraint
  if (maxTokenBudget) {
    directiveConstraints.__budgetLimit = {
      priority: 100, // High priority
      when: (facts: any) => getAgentState(facts).tokenUsage > maxTokenBudget,
      require: { type: "__PAUSE_BUDGET_EXCEEDED" } as PauseBudgetExceededReq,
    };
  }

  // Convert user resolvers
  const directiveResolvers: Record<string, any> =
    convertOrchestratorResolvers<F>(
      resolvers,
      (agent, input, currentFacts, opts) =>
        runAgentWithGuardrailsFn(agent, input, currentFacts, opts),
      () => system.facts,
    );

  // Add built-in pause resolver
  directiveResolvers.__pause = {
    requirement: requirementGuard<PauseBudgetExceededReq>(
      "__PAUSE_BUDGET_EXCEEDED",
    ),
    resolve: async (_req: Requirement, context: any) => {
      const currentAgent = getAgentState(context.facts);
      setAgentState(context.facts, {
        ...currentAgent,
        status: "paused",
      });
    },
  };

  // ---- Debug Timeline setup ----
  let timeline: DebugTimeline | null = null;
  if (debug) {
    timeline = createDebugTimeline({
      getSnapshotId: () => {
        try {
          return system.history?.currentIndex ?? null;
        } catch {
          return null;
        }
      },
      goToSnapshot: (snapshotId: number) => {
        try {
          system.history?.goTo(snapshotId);
        } catch {
          // System may not support goTo
        }
      },
    });
  }

  // Create callback plugin for onApprovalRequest
  const callbackPlugin = createCallbackPlugin(
    "directive-ai-callbacks",
    {}, // No requirement callbacks needed, approval is handled separately
  );

  // Create module
  const orchestratorModule = createModule("directive-ai-orchestrator", {
    schema: combinedSchema,
    init: (facts) => {
      setAgentState(facts, {
        status: "idle",
        currentAgent: null,
        input: null,
        output: null,
        error: null,
        tokenUsage: 0,
        turnCount: 0,
        startedAt: null,
        completedAt: null,
      });
      setApprovalState(facts, {
        pending: [],
        approved: [],
        rejected: [],
      });
      setConversation(facts, []);
      setToolCalls(facts, []);
      setBreakpointState(facts, { pending: [], resolved: [], cancelled: [] });
      setBridgeFact(facts, "__budgetWarningFired", false);
      if (init) {
        const state = getOrchestratorState(facts);
        const combinedFacts = { ...facts, ...state } as unknown as F &
          OrchestratorState;
        init(combinedFacts);
      }
    },
    constraints: directiveConstraints,
    resolvers: directiveResolvers as any,
  });

  // Build plugins array with optional timeline plugin
  const allPlugins = [...plugins, callbackPlugin];
  if (debug && timeline) {
    allPlugins.push(
      createDebugTimelinePlugin(timeline, () => {
        try {
          return system.history?.currentIndex ?? null;
        } catch {
          return null;
        }
      }),
    );
  }

  // Create system. The orchestrator installs only the parts its options use:
  // history for `debug` (timeline snapshots, checkpoint/restore), inspect for
  // `metaContext` (it reads `system.inspect()` before each run). Meta is
  // installed when a plugin declares it needs it (the PII guardrail reads fact
  // tags), since a caller has no other way to pass a part to this system.
  const partsNeeded = pluginPartsNeeded(plugins);
  system = createSystem({
    module: orchestratorModule,
    plugins: allPlugins,
    history: debug ? historyFeature() : undefined,
    inspect: options.metaContext ? inspectFeature() : undefined,
    meta: partsNeeded.has("meta") ? metaFeature() : undefined,
  });

  system.start();

  // ---- Budget pre-flight + TOCTOU reservation ----
  //
  // The legacy budget constraint fires AFTER `tokenUsage` is updated,
  // so a single run can overshoot by the full call cost AND N
  // concurrent runs can each individually pass the post-call check
  // collectively overshooting by N * maxTokenBudget.
  //
  // `inFlightReservation` tracks tokens reserved for currently-running
  // calls. The pre-flight check at the top of `runAgentWithGuardrails`
  // rejects when current usage PLUS reservations PLUS this call's
  // estimate would exceed the cap. When `budgetEstimateTokens` is
  // undefined (default), the reservation stays 0 and the pre-flight
  // only catches the "already over" case — a strict back-compat
  // behavior for consumers that didn't ship the new option.
  const inFlightReservation = { count: 0 };

  function resolveBudgetReservation(agent: AgentLike, input: string): number {
    if (budgetEstimateTokens === undefined) return 0;
    if (typeof budgetEstimateTokens === "number") {
      return Math.max(0, Math.floor(budgetEstimateTokens));
    }
    try {
      const n = budgetEstimateTokens(input, agent);
      return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Add a call's tokens to the agent's running total, and fire the budget
   * warning if this is the call that crosses the threshold.
   *
   * Called the moment a provider call ends, on either outcome, by both `run`
   * and `runStream`. The accrual used to sit after the output guardrails and
   * the `pre_output_guardrails` breakpoint, which put two throwing steps
   * between the spend and the ceiling that bounds it: an input that reliably
   * trips an output guardrail bought fifty provider calls and five hundred
   * thousand tokens against a thousand-token cap, with `facts.agent.tokenUsage`
   * still reading zero.
   */
  function accrueTokenUsage(tokens: number): void {
    if (tokens <= 0) {
      return;
    }
    let shouldWarn = false;
    let percentage = 0;
    system.batch(() => {
      const currentAgent = getAgentState(system.facts);
      const newTokenUsage = currentAgent.tokenUsage + tokens;
      setAgentState(system.facts, {
        ...currentAgent,
        tokenUsage: newTokenUsage,
      });

      if (maxTokenBudget && onBudgetWarning) {
        percentage = newTokenUsage / maxTokenBudget;
        const warningFired = getBridgeFact<boolean>(
          system.facts,
          "__budgetWarningFired",
        );
        if (percentage >= budgetWarningThreshold && !warningFired) {
          setBridgeFact(system.facts, "__budgetWarningFired", true);
          shouldWarn = true;
        }
      }
    });

    // Callbacks should not run inside a batch.
    if (shouldWarn) {
      try {
        onBudgetWarning!({
          currentTokens: getAgentState(system.facts).tokenUsage,
          maxBudget: maxTokenBudget!,
          percentage,
        });
      } catch (callbackError) {
        if (debug) {
          console.debug(
            "[Directive Orchestrator] onBudgetWarning threw:",
            callbackError,
          );
        }
      }
    }
  }

  // Helper to run agent with guardrails
  async function runAgentWithGuardrails<T>(
    agent: AgentLike,
    input: string,
    _currentFacts: F & OrchestratorState,
    opts?: RunOptions,
    callOptions?: RunCallOptions,
  ): Promise<RunResult<T>> {
    // ---- Budget pre-flight ----
    //
    // Reject BEFORE the LLM call when current usage + in-flight
    // reservations + this call's estimated cost would exceed the cap.
    // This closes the post-call constraint's TOCTOU window: with the
    // old behavior N concurrent runs each saw `tokenUsage = 0 < cap`,
    // all proceeded, and total spend was N * maxTokenBudget.
    //
    // When `budgetEstimateTokens` is undefined (default), `reserved`
    // is 0 — the check then only rejects when usage is already at or
    // past the cap (back-compat for consumers that haven't adopted
    // the reservation hint).
    let reserved = 0;
    if (maxTokenBudget) {
      const currentUsage = getAgentState(system.facts).tokenUsage;
      reserved = resolveBudgetReservation(agent, input);
      const projected = currentUsage + inFlightReservation.count + reserved;
      if (projected > maxTokenBudget) {
        throw new Error(
          `[Directive] Agent budget would be exceeded by this call: current=${currentUsage} + in-flight=${inFlightReservation.count} + estimate=${reserved} > maxTokenBudget=${maxTokenBudget}. Raise \`maxTokenBudget\`, lower \`budgetEstimateTokens\`, or reset \`tokenUsage\`.`,
        );
      }
      inFlightReservation.count += reserved;
    }

    try {
      return await runAgentWithGuardrailsBody<T>(
        agent,
        input,
        _currentFacts,
        opts,
        callOptions,
      );
    } finally {
      if (maxTokenBudget && reserved > 0) {
        inFlightReservation.count = Math.max(
          0,
          inFlightReservation.count - reserved,
        );
      }
    }
  }

  /**
   * Self-healing fallback chain shared by both CB composition strategies.
   * Tries `fallbackRunners` (in order), then `fallbackAgent`, then the
   * `fallback-response` degradation policy. Re-throws the original
   * error when no fallback succeeds (or `selfHealing` is not configured).
   */
  /**
   * Reserve tokens for a fallback call against the running budget,
   * invoke the work, and release the reservation in `finally`. Without
   * this, fallback runners and the fallback agent bypass the
   * pre-flight reservation that the primary path runs in
   * `runAgentWithGuardrails` — a primary failure caused by budget
   * pressure would then drive the fallback into the SAME overshoot
   * the pre-flight existed to prevent.
   *
   * When `budgetEstimateTokens` is undefined (default), `reserve()`
   * returns 0 and this is a no-op — the back-compat path.
   */
  async function withFallbackBudgetReservation<T>(
    agent: AgentLike,
    input: string,
    work: () => Promise<RunResult<T>>,
  ): Promise<RunResult<T>> {
    const reserved = resolveBudgetReservation(agent, input);
    if (reserved <= 0) {
      return await work();
    }
    inFlightReservation.count += reserved;
    try {
      return await work();
    } finally {
      inFlightReservation.count = Math.max(
        0,
        inFlightReservation.count - reserved,
      );
    }
  }

  async function applySelfHealingFallback<T>(
    error: unknown,
    agent: AgentLike,
    input: string,
    opts?: RunOptions,
  ): Promise<RunResult<T>> {
    if (!selfHealing) throw error;

    if (selfHealing.fallbackRunners) {
      for (const fallbackRunner of selfHealing.fallbackRunners) {
        try {
          const rerouteEvent: RerouteEvent = {
            originalAgent: agent.name,
            reroutedTo: "fallback-runner",
            reason: error instanceof Error ? error.message : String(error),
            timestamp: Date.now(),
          };
          try {
            selfHealing.onReroute?.(rerouteEvent);
          } catch {
            /* non-fatal */
          }
          if (timeline) {
            timeline.record({
              type: "reroute",
              timestamp: Date.now(),
              agentId: agent.name,
              snapshotId: null,
              from: agent.name,
              to: "fallback-runner",
              reason: error instanceof Error ? error.message : String(error),
            });
          }
          return await withFallbackBudgetReservation<T>(agent, input, () =>
            fallbackRunner<T>(agent, input, opts),
          );
        } catch {
          // Try next fallback
        }
      }
    }

    if (selfHealing.fallbackAgent) {
      try {
        const rerouteEvent: RerouteEvent = {
          originalAgent: agent.name,
          reroutedTo: selfHealing.fallbackAgent.name,
          reason: error instanceof Error ? error.message : String(error),
          timestamp: Date.now(),
        };
        try {
          selfHealing.onReroute?.(rerouteEvent);
        } catch {
          /* non-fatal */
        }
        if (timeline) {
          timeline.record({
            type: "reroute",
            timestamp: Date.now(),
            agentId: agent.name,
            snapshotId: null,
            from: agent.name,
            to: selfHealing.fallbackAgent.name,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
        const fallbackAgent = selfHealing.fallbackAgent;
        return await withFallbackBudgetReservation<T>(
          fallbackAgent,
          input,
          () => runner<T>(fallbackAgent, input, opts),
        );
      } catch {
        // Fallback agent also failed
      }
    }

    if (
      selfHealing.degradation === "fallback-response" &&
      selfHealing.fallbackResponse !== undefined
    ) {
      return {
        output: selfHealing.fallbackResponse as T,
        messages: [],
        toolCalls: [],
        totalTokens: 0,
      };
    }

    throw error;
  }

  /**
   * The runner as configured: structured output first, then the circuit
   * breaker, so the breaker counts each schema attempt.
   *
   * Both entry points build it here. `runStream` used to invoke the bare
   * `runner` instead, which meant an orchestrator configured with an
   * `outputSchema` or a `circuitBreaker` quietly had neither the moment the
   * caller streamed – the one path where a schema retry is also a visible
   * generation boundary.
   */
  function buildEffectiveRunner(callOptions?: RunCallOptions): AgentRunner {
    const effectiveSchema =
      callOptions?.outputSchema !== undefined
        ? callOptions.outputSchema
        : outputSchema;

    let effectiveRunner = runner;
    if (effectiveSchema) {
      effectiveRunner = withStructuredOutput(runner, {
        schema: effectiveSchema,
        maxRetries: callOptions?.maxSchemaRetries ?? maxSchemaRetries ?? 2,
      });
    }

    // Circuit-breaker per attempt. When `circuitBreaker` is configured and
    // `retryInsideCircuit` is false (the new default), wrap the runner so
    // every retry attempt inside `executeAgentWithRetry` is gated by the
    // breaker. Each failure counts toward `failureThreshold`; an open breaker
    // short-circuits remaining retries.
    if (circuitBreaker && !retryInsideCircuit) {
      const inner = effectiveRunner;
      effectiveRunner = (<U>(a: AgentLike, i: string, o?: RunOptions) =>
        circuitBreaker!.execute(() =>
          inner<U>(a, i, o),
        )) as typeof effectiveRunner;
    }

    return effectiveRunner;
  }

  async function runAgentWithGuardrailsBody<T>(
    agent: AgentLike,
    input: string,
    _currentFacts: F & OrchestratorState,
    opts?: RunOptions,
    callOptions?: RunCallOptions,
  ): Promise<RunResult<T>> {
    // ---- Circuit-breaker composition ----
    //
    // Two strategies, controlled by `retryInsideCircuit`:
    //
    // - `false` (default, the bug fix): the breaker wraps each retry
    //   attempt INSIDE `executeAgentWithRetry` (see Inner). The outer
    //   path here runs Inner directly. Self-healing fallback still
    //   fires when the breaker open-circuits or every attempt fails.
    // - `true` (legacy): the breaker wraps the whole Inner call so
    //   retries are hidden from the breaker.
    if (circuitBreaker && retryInsideCircuit) {
      // Legacy strategy: CB wraps the whole Inner (including its retry
      // loop). Hidden retries don't count toward `failureThreshold`.
      try {
        return await circuitBreaker.execute(() =>
          runAgentWithGuardrailsInner<T>(
            agent,
            input,
            _currentFacts,
            opts,
            callOptions,
          ),
        );
      } catch (error) {
        return applySelfHealingFallback<T>(error, agent, input, opts);
      }
    }

    // New-default + no-CB strategy: Inner runs once. When CB is
    // configured, Inner wraps each retry attempt with CB internally
    // (see `effectiveRunner` setup in Inner). Self-healing still kicks
    // in if Inner ultimately throws.
    try {
      return await runAgentWithGuardrailsInner<T>(
        agent,
        input,
        _currentFacts,
        opts,
        callOptions,
      );
    } catch (error) {
      if (circuitBreaker || selfHealing) {
        return applySelfHealingFallback<T>(error, agent, input, opts);
      }
      throw error;
    }
  }

  async function runAgentWithGuardrailsInner<T>(
    agent: AgentLike,
    input: string,
    _currentFacts: F & OrchestratorState,
    opts?: RunOptions,
    callOptions?: RunCallOptions,
  ): Promise<RunResult<T>> {
    const startTime = Date.now();

    // Inject memory context into agent instructions if memory is configured
    if (memory) {
      const contextMessages = memory.getContextMessages();
      if (contextMessages.length > 0) {
        const contextStr = contextMessages
          .map((m) => `${m.role}: ${m.content}`)
          .join("\n");
        agent = {
          ...agent,
          instructions: `${agent.instructions ?? ""}\n\nConversation context:\n${contextStr}`,
        };
      }
    }

    // Inject system meta context if enabled
    if (options.metaContext) {
      const metaStr = formatSystemMeta(system.inspect());
      if (metaStr) {
        agent = {
          ...agent,
          instructions: `${agent.instructions ?? ""}\n\n${metaStr}`,
        };
      }
    }

    // Breakpoint: pre_input_guardrails
    if (breakpoints && breakpoints.length > 0) {
      const bpContext: BreakpointContext = {
        agentId: agent.name,
        agentName: agent.name,
        input,
        state: system.facts.$store.toObject(),
        breakpointType: "pre_input_guardrails",
      };
      const mods = await handleBreakpoint(
        "pre_input_guardrails",
        bpContext,
        callOptions?.signal ?? opts?.signal,
      );
      if (mods?.skip) {
        return {
          output: undefined as T,
          messages: [],
          toolCalls: [],
          totalTokens: 0,
        };
      }
      if (mods?.input) {
        input = mods.input;
      }
    }

    // Resolve which guardrails to use: per-call override > orchestrator defaults
    const effectiveInputGuardrails =
      callOptions?.inputGuardrails !== undefined
        ? callOptions.inputGuardrails
        : (guardrails.input ?? []);
    const effectiveOutputGuardrails =
      callOptions?.outputGuardrails !== undefined
        ? callOptions.outputGuardrails
        : (guardrails.output ?? []);

    // Run input guardrails BEFORE agent_start so timeline shows correct order
    const inputGuardrailsList = effectiveInputGuardrails.map((g, i) =>
      normalizeGuardrail(g, i, "input"),
    );
    for (const guardrail of inputGuardrailsList) {
      const { name } = guardrail;
      const context = {
        agentName: agent.name,
        input,
        facts: system.facts.$store.toObject(),
      };
      const guardStartTime = Date.now();
      const result = await executeGuardrailWithRetry(
        guardrail,
        { input, agentName: agent.name },
        context,
      );
      // Call onGuardrailCheck hook
      fireHook("onGuardrailCheck", {
        agentId: agent.name,
        guardrailName: name,
        guardrailType: "input",
        passed: result.passed,
        reason: result.reason,
        durationMs: Date.now() - guardStartTime,
        timestamp: Date.now(),
      });
      if (!result.passed) {
        throw new GuardrailError({
          code: "INPUT_GUARDRAIL_FAILED",
          message: `Input guardrail "${name}" failed: ${result.reason}`,
          guardrailName: name,
          guardrailType: "input",
          userMessage: result.reason ?? "Input validation failed",
          agentName: agent.name,
          input,
        });
      }
      if (result.transformed !== undefined) {
        input = result.transformed as string;
      }
    }

    // Call onAgentStart hook (after guardrails pass)
    fireHook("onAgentStart", {
      agentName: agent.name,
      input,
      timestamp: startTime,
    });

    if (timeline) {
      timeline.record({
        type: "agent_start",
        timestamp: Date.now(),
        agentId: agent.name,
        snapshotId: null,
        inputLength: input.length,
        modelId: agent.model ?? undefined,
        ...(agent.instructions
          ? { instructions: agent.instructions.slice(0, MAX_VERBOSE_LENGTH) }
          : {}),
        input: input.slice(0, MAX_VERBOSE_LENGTH),
      });
    }

    // Update state
    system.batch(() => {
      const currentAgent = getAgentState(system.facts);
      setAgentState(system.facts, {
        ...currentAgent,
        status: "running",
        currentAgent: agent.name,
        input,
        startedAt: Date.now(),
      });
    });

    // Breakpoint: pre_agent_run
    if (breakpoints && breakpoints.length > 0) {
      const bpContext: BreakpointContext = {
        agentId: agent.name,
        agentName: agent.name,
        input,
        state: system.facts.$store.toObject(),
        breakpointType: "pre_agent_run",
      };
      const mods = await handleBreakpoint(
        "pre_agent_run",
        bpContext,
        callOptions?.signal ?? opts?.signal,
      );
      if (mods?.skip) {
        return {
          output: undefined as T,
          messages: [],
          toolCalls: [],
          totalTokens: 0,
        };
      }
      if (mods?.input) {
        input = mods.input;
      }
    }

    const effectiveRunner = buildEffectiveRunner(callOptions);

    // Per-delta streaming for `run`. `RunCallOptions` is a distinct type from
    // `RunOptions` and the internal `opts` is undefined on this path, so the
    // caller's `onToken` has to be forwarded explicitly. The wrapper counts
    // deltas so a runner that quietly ignored the request can be named.
    //
    // `onToken` is annotated `=> void` so that `(token) => buffer.push(token)`
    // stays assignable, but the adapters await whatever it returns. Read it
    // back as value-returning so the wrapper can hand the caller's promise
    // along and leave backpressure intact.
    const callerOnToken = (callOptions?.onToken ?? opts?.onToken) as
      | TokenSink
      | undefined;
    let runDeltaCount = 0;
    // What the provider delivered, measured as it arrives. A call that throws
    // has no result to read, and this is all there is to charge it from.
    let runDeltaChars = 0;
    const countingOnToken = callerOnToken
      ? (token: string): unknown => {
          runDeltaCount++;
          runDeltaChars += token.length;

          return callerOnToken(token);
        }
      : undefined;

    // The same boundary `runStream` reports as a `stream_restart` chunk. It
    // travels on the options object, so the wrappers below – retry, fallback,
    // structured output – report their own re-invocations through it without
    // the orchestrator having to know they are there.
    const callerOnStreamRestart =
      callOptions?.onStreamRestart ?? opts?.onStreamRestart;
    const notifyStreamRestart = (reason: StreamRestartReason): void => {
      try {
        callerOnStreamRestart?.(reason);
      } catch {
        /* consumer callback errors must not disrupt the run */
      }
    };

    // Run the agent with retry support. What it cost is accrued the moment it
    // ends, before anything that can throw between here and the ceiling.
    const agentCall = executeAgentWithRetry<T>(
      effectiveRunner,
      agent,
      input,
      {
        ...opts,
        signal: opts?.signal,
        onToken: countingOnToken,
        onStreamRestart: callerOnStreamRestart
          ? notifyStreamRestart
          : undefined,
        onMessage: (message) => {
          const currentConversation = getConversation(system.facts);
          const updated = [...currentConversation, message];
          setConversation(
            system.facts,
            updated.length > MAX_CONVERSATION_MESSAGES
              ? updated.slice(-MAX_CONVERSATION_MESSAGES)
              : updated,
          );
          opts?.onMessage?.(message);
        },
        onToolCall: async (toolCall) => {
          // Run tool call guardrails with retry support
          const toolCallGuardrails = (guardrails.toolCall ?? []).map((g, i) =>
            normalizeGuardrail(g, i, "toolCall"),
          );
          for (const guardrail of toolCallGuardrails) {
            const { name } = guardrail;
            const context = {
              agentName: agent.name,
              input,
              facts: system.facts.$store.toObject(),
            };
            const guardStartTime = Date.now();
            const guardResult = await executeGuardrailWithRetry(
              guardrail,
              { toolCall, agentName: agent.name, input },
              context,
            );
            fireHook("onGuardrailCheck", {
              agentId: agent.name,
              guardrailName: name,
              guardrailType: "toolCall",
              passed: guardResult.passed,
              reason: guardResult.reason,
              durationMs: Date.now() - guardStartTime,
              timestamp: Date.now(),
            });
            if (!guardResult.passed) {
              throw new GuardrailError({
                code: "TOOL_CALL_GUARDRAIL_FAILED",
                message: `Tool call guardrail "${name}" failed: ${guardResult.reason}`,
                guardrailName: name,
                guardrailType: "toolCall",
                userMessage: guardResult.reason ?? "Tool call blocked",
                data: { toolCall },
                agentName: agent.name,
                input,
              });
            }
          }

          // Check if approval is needed
          if (!autoApproveToolCalls) {
            const approvalId = `tool-${toolCall.id}`;
            const approvalRequest: ApprovalRequest = {
              id: approvalId,
              type: "tool_call",
              agentName: agent.name,
              description: `Tool call: ${toolCall.name}`,
              data: toolCall,
              requestedAt: Date.now(),
            };

            system.batch(() => {
              const currentApproval = getApprovalState(system.facts);
              setApprovalState(system.facts, {
                ...currentApproval,
                pending: [...currentApproval.pending, approvalRequest],
              });
            });

            onApprovalRequest?.(approvalRequest);

            // Wait for approval (pass signal so abort cancels the wait)
            await waitForApproval(
              approvalId,
              callOptions?.signal ?? opts?.signal,
            );
          }

          const currentToolCalls = getToolCalls(system.facts);
          const updatedToolCalls = [...currentToolCalls, toolCall];
          setToolCalls(
            system.facts,
            updatedToolCalls.length > MAX_TOOL_CALLS
              ? updatedToolCalls.slice(-MAX_TOOL_CALLS)
              : updatedToolCalls,
          );
          opts?.onToolCall?.(toolCall);
        },
      },
      agentRetry
        ? {
            ...agentRetry,
            onRetry: (attempt, error, delayMs) => {
              // The orchestrator's own retry re-invokes the runner too.
              notifyStreamRestart("retry");
              agentRetry.onRetry?.(attempt, error, delayMs);
              fireHook("onAgentRetry", {
                agentName: agent.name,
                input,
                attempt,
                error,
                delayMs,
                timestamp: Date.now(),
              });
            },
          }
        : undefined,
    );

    let result: RunResult<T>;
    try {
      result = await agentCall;
    } catch (err) {
      // Charge what arrived before it failed, and nothing when nothing did.
      accrueTokenUsage(tokensForBudget(input, undefined, runDeltaChars));

      throw err;
    }
    accrueTokenUsage(tokensForBudget(input, result, runDeltaChars));

    reportIfRunnerIgnoredOnToken(
      agent.name,
      callerOnToken !== undefined,
      runDeltaCount,
      result.output,
    );

    // Breakpoint: pre_output_guardrails
    if (breakpoints && breakpoints.length > 0) {
      const bpContext: BreakpointContext = {
        agentId: agent.name,
        agentName: agent.name,
        input,
        state: system.facts.$store.toObject(),
        breakpointType: "pre_output_guardrails",
      };
      const mods = await handleBreakpoint(
        "pre_output_guardrails",
        bpContext,
        callOptions?.signal ?? opts?.signal,
      );
      if (mods?.skip) {
        return {
          output: undefined as T,
          messages: [],
          toolCalls: [],
          totalTokens: 0,
        };
      }
      if (mods?.input) {
        input = mods.input;
      }
    }

    // Run output guardrails with retry support
    const outputGuardrailsList = effectiveOutputGuardrails.map((g, i) =>
      normalizeGuardrail(g, i, "output"),
    );
    for (const guardrail of outputGuardrailsList) {
      const { name } = guardrail;
      const context = {
        agentName: agent.name,
        input,
        facts: system.facts.$store.toObject(),
      };
      const guardStartTime = Date.now();
      const guardResult = await executeGuardrailWithRetry(
        guardrail,
        {
          output: result.output,
          agentName: agent.name,
          input,
          messages: result.messages,
        },
        context,
      );
      fireHook("onGuardrailCheck", {
        agentId: agent.name,
        guardrailName: name,
        guardrailType: "output",
        passed: guardResult.passed,
        reason: guardResult.reason,
        durationMs: Date.now() - guardStartTime,
        timestamp: Date.now(),
      });
      if (!guardResult.passed) {
        throw new GuardrailError({
          code: "OUTPUT_GUARDRAIL_FAILED",
          message: `Output guardrail "${name}" failed: ${guardResult.reason}`,
          guardrailName: name,
          guardrailType: "output",
          userMessage: guardResult.reason ?? "Output validation failed",
          agentName: agent.name,
          input,
        });
      }
      if (guardResult.transformed !== undefined) {
        (result as { output: unknown }).output = guardResult.transformed;
      }
    }

    // Update state. Tokens were accrued when the call ended, so this writes
    // only what the guardrails could still have changed.
    system.batch(() => {
      const currentAgent = getAgentState(system.facts);
      setAgentState(system.facts, {
        ...currentAgent,
        status: "completed",
        output: result.output,
        turnCount: currentAgent.turnCount + result.messages.length,
        completedAt: Date.now(),
      });
    });

    // Store messages in memory if configured (best-effort)
    if (memory && result.messages.length > 0) {
      try {
        memory.addMessages(result.messages);
      } catch (memoryError) {
        if (debug) {
          console.debug("[Directive] Memory addMessages failed:", memoryError);
        }
      }
    }

    // Call onAgentComplete hook
    fireHook("onAgentComplete", {
      agentName: agent.name,
      input,
      output: result.output,
      tokenUsage: result.totalTokens,
      durationMs: Date.now() - startTime,
      timestamp: Date.now(),
    });

    if (timeline) {
      const outputStr =
        typeof result.output === "string"
          ? result.output
          : JSON.stringify(result.output);
      timeline.record({
        type: "agent_complete",
        timestamp: Date.now(),
        agentId: agent.name,
        snapshotId: null,
        outputLength: outputStr?.length ?? 0,
        totalTokens: result.totalTokens,
        ...timelineTokenCounts(result.tokenUsage),
        durationMs: Date.now() - startTime,
        modelId: agent.model ?? undefined,
        output: outputStr.slice(0, MAX_VERBOSE_LENGTH),
      });
    }

    // Breakpoint: post_run
    if (breakpoints && breakpoints.length > 0) {
      const bpContext: BreakpointContext = {
        agentId: agent.name,
        agentName: agent.name,
        input,
        state: system.facts.$store.toObject(),
        breakpointType: "post_run",
      };
      const mods = await handleBreakpoint(
        "post_run",
        bpContext,
        callOptions?.signal ?? opts?.signal,
      );
      if (mods?.skip) {
        return {
          output: undefined as T,
          messages: [],
          toolCalls: [],
          totalTokens: 0,
        };
      }
      if (mods?.input) {
        input = mods.input;
      }
    }

    return result;
  }

  // Assign the function to the forward-declared variable
  runAgentWithGuardrailsFn = runAgentWithGuardrails;

  // ---- Live stream registry ----
  // Streams handed out by `runStream` that have not reached a terminal chunk.
  // `destroy()` walks this so an in-flight run is aborted and its consumers
  // released; a stream left open at that moment parks every `for await` on a
  // waiter that nothing will ever resolve, and leaves the provider request –
  // and the spend it is accruing – with nothing to cancel it.
  //
  // Each entry removes itself the moment its stream closes, whether that is
  // `done`, an error, or `abort()`, so the set holds only what is genuinely
  // open. Without that a long-lived orchestrator would accumulate one entry
  // per completed run forever, which is the worse version of this bug.
  const liveStreams = new Set<{ shutdown: () => void }>();
  // `liveContext` subscriptions still attached after their stream closed —
  // only `interrupt()` leaves one that way, and `destroy()` still has to
  // detach it.
  const liveContextTeardowns = new Set<() => void>();

  // ---- Breakpoint infrastructure ----
  const breakpointModifications = new Map<string, BreakpointModifications>();
  const breakpointCancelReasons = new Map<string, string>();

  function waitForBreakpointResolution(
    bpId: string,
    signal?: AbortSignal,
  ): Promise<BreakpointModifications | null> {
    if (signal?.aborted) {
      return Promise.reject(
        signal.reason ?? new Error("Aborted while waiting for breakpoint"),
      );
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;

      const cleanupAll = () => {
        if (settled) {
          return;
        }

        settled = true;
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        if (signal) {
          signal.removeEventListener("abort", onAbort);
        }
        unsubscribe();
      };

      const onAbort = () => {
        cleanupAll();
        reject(
          signal!.reason ?? new Error(`Breakpoint wait for ${bpId} aborted`),
        );
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const unsubscribe = system.facts.$store.subscribe(
        [BREAKPOINT_KEY],
        () => {
          if (settled) {
            return;
          }

          const bpState = getBreakpointState(system.facts);
          if (bpState.resolved.includes(bpId)) {
            cleanupAll();
            const mods = breakpointModifications.get(bpId) ?? null;
            breakpointModifications.delete(bpId);
            resolve(mods);
          } else if (bpState.cancelled.includes(bpId)) {
            cleanupAll();
            breakpointModifications.delete(bpId);
            const cancelReason = breakpointCancelReasons.get(bpId);
            breakpointCancelReasons.delete(bpId);
            reject(
              new Error(
                cancelReason
                  ? `Breakpoint ${bpId} was cancelled: ${cancelReason}`
                  : `Breakpoint ${bpId} was cancelled`,
              ),
            );
          }
        },
      );

      const bpTimeout = breakpointTimeoutMs ?? 300000;
      timeoutId = setTimeout(() => {
        if (settled) {
          return;
        }

        cleanupAll();
        breakpointModifications.delete(bpId);
        breakpointCancelReasons.delete(bpId);
        reject(
          new Error(
            `[Directive] Breakpoint timeout: ${bpId} not resolved within ${Math.round(bpTimeout / 1000)}s`,
          ),
        );
      }, bpTimeout);
    });
  }

  async function handleBreakpoint(
    type: string,
    context: BreakpointContext,
    signal?: AbortSignal,
  ): Promise<BreakpointModifications | null> {
    if (!breakpoints || breakpoints.length === 0) {
      return null;
    }

    const match = matchBreakpoint(
      breakpoints as BreakpointConfig<string>[],
      type,
      context,
    );
    if (!match) {
      return null;
    }

    const bpId = createBreakpointId();
    const request: BreakpointRequest = {
      id: bpId,
      type,
      agentId: context.agentId,
      input: context.input,
      label: match.label,
      requestedAt: Date.now(),
    };

    system.batch(() => {
      const bpState = getBreakpointState(system.facts);
      setBreakpointState(system.facts, {
        ...bpState,
        pending: [...bpState.pending, request],
      });
    });

    try {
      onBreakpoint?.(request);
    } catch {
      /* non-fatal */
    }
    try {
      hooks.onBreakpoint?.(request);
    } catch {
      /* non-fatal */
    }

    if (timeline) {
      timeline.record({
        type: "breakpoint_hit",
        timestamp: Date.now(),
        snapshotId: null,
        agentId: context.agentId,
        breakpointId: bpId,
        breakpointType: type,
        label: match.label,
      });
    }

    const mods = await waitForBreakpointResolution(bpId, signal);

    if (timeline) {
      timeline.record({
        type: "breakpoint_resumed",
        timestamp: Date.now(),
        snapshotId: null,
        agentId: context.agentId,
        breakpointId: bpId,
        modified: !!mods?.input,
        skipped: !!mods?.skip,
      });
    }

    return mods;
  }

  // Wait for approval with configurable timeout and abort signal support
  function waitForApproval(
    requestId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(
        signal.reason ?? new Error("Aborted while waiting for approval"),
      );
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;

      const cleanupAll = () => {
        if (settled) {
          return;
        }

        settled = true;
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        if (signal) {
          signal.removeEventListener("abort", onAbort);
        }
        unsubscribe();
      };

      const onAbort = () => {
        cleanupAll();
        reject(
          signal!.reason ?? new Error(`Approval wait for ${requestId} aborted`),
        );
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const unsubscribe = system.facts.$store.subscribe([APPROVAL_KEY], () => {
        if (settled) {
          return;
        }

        const approval = getApprovalState(system.facts);
        if (approval.approved.includes(requestId)) {
          cleanupAll();
          resolve();
        } else {
          const rejectedRequest = approval.rejected.find(
            (r) => r.id === requestId,
          );
          if (rejectedRequest) {
            cleanupAll();
            const errorMsg = rejectedRequest.reason
              ? `Request ${requestId} rejected: ${rejectedRequest.reason}`
              : `Request ${requestId} rejected`;
            reject(new Error(errorMsg));
          }
        }
      });

      // Set timeout to prevent indefinite hanging (uses configured approvalTimeoutMs)
      timeoutId = setTimeout(() => {
        if (settled) {
          return;
        }

        cleanupAll();
        const timeoutSeconds = Math.round(approvalTimeoutMs / 1000);
        reject(
          new Error(
            `[Directive] Approval timeout: Request ${requestId} not resolved within ${timeoutSeconds}s.\nSolutions:\n  1. Handle via onApprovalRequest callback and call orchestrator.approve()/reject()\n  2. Set autoApproveToolCalls: true to auto-approve\n  3. Increase approvalTimeoutMs (current: ${approvalTimeoutMs}ms)\nSee: https://directive.run/docs/ai/running-agents`,
          ),
        );
      }, approvalTimeoutMs);
    });
  }

  /** Get facts as the combined type for external access */
  function getCombinedFacts(): F & OrchestratorState {
    const state = getOrchestratorState(system.facts);

    return { ...state } as unknown as F & OrchestratorState;
  }

  const orchestrator: AgentOrchestrator<F> = {
    system: system as unknown as System<any>,
    get facts() {
      return getCombinedFacts();
    },
    get totalTokens() {
      return getAgentState(system.facts).tokenUsage;
    },
    get timeline() {
      return timeline;
    },

    async run<T>(
      agent: AgentLike,
      input: string,
      options?: RunCallOptions,
    ): Promise<RunResult<T>> {
      return runAgentWithGuardrails<T>(
        agent,
        input,
        getCombinedFacts(),
        undefined,
        options,
      );
    },

    runStream<T>(
      agent: AgentLike,
      input: string,
      options: {
        signal?: AbortSignal;
        deltas?: boolean;
        onToken?: (token: string) => void;
        liveContext?: LiveContextOptions<F & OrchestratorState>;
      } = {},
    ): OrchestratorStreamResult<T> {
      const abortController = new AbortController();
      const MAX_STREAM_BUFFER = 10_000;
      const chunks = new ChunkBuffer<OrchestratorStreamChunk>(
        MAX_STREAM_BUFFER,
      );
      const waiters: Array<(chunk: OrchestratorStreamChunk | null) => void> =
        [];
      let closed = false;
      const startTime = Date.now();
      let tokenCount = 0;
      const MAX_ACCUMULATED_OUTPUT = 100_000;
      let accumulatedOutput = "";
      // Chunks lost because the consumer fell behind – reported on `done`.
      let droppedChunks = 0;
      // `token` chunks emitted for the current generation. Reset at every
      // generation boundary so `deltaCount` describes the response the
      // consumer is currently assembling, not the ones that were abandoned.
      let deltaCount = 0;
      // Which generation the consumer is assembling. 1 until the first
      // re-invocation of the runner.
      let generation = 1;
      // How many of those deltas have already been attributed to a completed
      // assistant message. The difference tells `onMessage` whether real
      // deltas arrived for the message it is being handed.
      let deltasAttributedToMessages = 0;
      // Deltas that came from the runner rather than from whole-message
      // synthesis, across every generation. Zero at the end of a run that
      // asked for streaming means the runner ignored the request.
      let realDeltaCount = 0;
      // Characters of those deltas, across every generation. A run that throws
      // has no result to price, and this is what the provider delivered.
      let realDeltaChars = 0;
      // How many times the runner was re-invoked, whether or not deltas were
      // asked for. `generation` only moves when they were, so reporting
      // `generation - 1` made restarts structurally zero on the buffered path –
      // a figure that read "none happened" when it meant "not measured".
      let restarts = 0;
      // When the first `token` chunk was emitted. Undefined until then, which
      // is what distinguishes a provider that has said nothing from a consumer
      // that has read nothing.
      let firstTokenAt: number | undefined;
      // `onToken` implies `deltas` – a callback is only useful if deltas flow.
      const streamRequested =
        options.deltas === true || options.onToken !== undefined;

      // Combine external abort signal
      let abortHandler: (() => void) | undefined;
      if (options.signal) {
        abortHandler = () => abortController.abort();
        options.signal.addEventListener("abort", abortHandler, { once: true });
      }

      const cleanup = () => {
        if (abortHandler && options.signal) {
          options.signal.removeEventListener("abort", abortHandler);
        }
      };

      // Push a chunk to the stream
      const pushChunk = (chunk: OrchestratorStreamChunk) => {
        if (closed) return;
        if (firstTokenAt === undefined && chunk.type === "token") {
          firstTokenAt = Date.now();
        }
        const waiter = waiters.shift();
        if (waiter) {
          waiter(chunk);
        } else {
          // Drop the NEWEST droppable chunk on overflow. Evicting the oldest
          // kept the tail of a response and silently deleted its beginning,
          // which at per-delta granularity is the difference between a
          // truncated answer and a beheaded one. A control chunk is admitted
          // ahead of any droppable chunk still buffered, but the cap applies
          // to it too – exempting control chunks let a stalled consumer
          // accumulate them without limit.
          droppedChunks += chunks.admit(chunk);
        }
      };

      // Registered in `liveStreams` for as long as this stream is open. The
      // real body is assigned below, once `tearDownLiveContext` exists.
      const streamHandle: { shutdown: () => void } = { shutdown: () => {} };

      // Close the stream
      const closeStream = () => {
        // This stream is no longer something `destroy()` needs to reach.
        liveStreams.delete(streamHandle);
        closed = true;
        cleanup();
        for (const waiter of waiters) {
          waiter(null);
        }
        waiters.length = 0;
      };

      // Append to the partial output the consumer sees on `interrupted` and
      // `guardrail_triggered`, keeping the tail bounded without bisecting a
      // surrogate pair.
      const appendToAccumulated = (text: string) => {
        accumulatedOutput = sliceTailByCodePoint(
          accumulatedOutput + text,
          MAX_ACCUMULATED_OUTPUT,
        );
      };

      // A generation boundary: the runner is about to be re-invoked and will
      // replay the whole response, so everything the consumer rendered for the
      // previous generation is void. Only emitted when the caller asked for
      // deltas – without that the response arrives as a single whole-message
      // chunk and there is nothing part-rendered to discard.
      const beginGeneration = (reason: StreamRestartReason) => {
        // A re-invocation happened whether or not anyone is rendering deltas,
        // and `getStats()` reports it either way.
        restarts++;
        if (!streamRequested) {
          return;
        }
        generation++;
        pushChunk({ type: "stream_restart", reason, generation });
        deltaCount = 0;
        deltasAttributedToMessages = 0;
        accumulatedOutput = "";
      };

      // The orchestrator's own `onToken`, handed to the runner through the
      // options it already builds – so deltas arrive with retry, guardrails,
      // tool-call approval and the facts bridge all still in force. The
      // caller's callback is invoked last and its return value passed back, so
      // returning a promise still applies backpressure to the provider. With
      // `deltas: true` and no callback there is nothing to await and the
      // chunks are the whole point.
      const callerOnToken = options.onToken as TokenSink | undefined;
      const handleDelta = streamRequested
        ? (token: string): unknown => {
            deltaCount++;
            realDeltaCount++;
            realDeltaChars += token.length;
            appendToAccumulated(token);
            pushChunk({
              type: "token",
              data: token,
              deltaCount,
              generation,
              tokenCount: deltaCount,
            });

            return callerOnToken?.(token);
          }
        : undefined;

      // RFC 0005: wire liveContext subscriptions BEFORE the resultPromise
      // IIFE constructs (which starts running synchronously). Even though
      // the IIFE's sync prefix today does no fact-mutating work before
      // its first await, hoisting the subscription removes any latent
      // race where a future IIFE prefix change could synchronously
      // mutate facts before subscribe wires up. The subscription
      // callback closes over `closed`, `pushChunk`, `accumulatedOutput`,
      // and `abortController` — all declared above and live by the
      // time a fact change can fire (which requires the IIFE to yield).
      //
      // RFC 0005 dev-mode guard: warn when liveContext.system === the
      // orchestrator's own system AND watched keys overlap bridge-state
      // keys. Without this, the orchestrator's own setAgentState calls
      // could trigger interruptWhen → abort, self-looping the run.
      let liveContextUnsub: (() => void) | null = null;
      const liveCfg = options.liveContext;
      if (liveCfg) {
        // — `mode` was briefly part of `LiveContextOptions` in
        // v1.18.0, removed in v1.19.0, and re-added as @deprecated in
        // v1.19.1+ for source-compat with v1.18 call sites. The field
        // is intentionally a runtime no-op; emit a one-shot warning
        // when a consumer actually sets it so they know to drop it.
        if ((liveCfg as any).mode !== undefined && !deprecatedModeWarned) {
          deprecatedModeWarned = true;
          // eslint-disable-next-line no-console
          console.warn(
            "[Directive] liveContext.mode is deprecated and has no runtime behavior — " +
              "the 1.x landing ships abort-and-emit only. Remove the field; " +
              "automatic re-prompt semantics will return in a follow-up RFC.",
          );
        }
        if (debug && (liveCfg.system as unknown) === (system as unknown)) {
          const bridgeKeys = ["agent", "conversation", "approvalState"];
          const overlap = liveCfg.keys.filter((k) =>
            bridgeKeys.some((bk) => k.startsWith(bk)),
          );
          if (overlap.length > 0) {
            console.warn(
              `[Directive] liveContext watches bridge-state keys (${overlap.join(", ")}) on the orchestrator's own system. The orchestrator's own setAgentState / setConversation / approvalState writes will trigger interruptWhen, self-looping the run. Use a separate system for liveContext, or scope \`keys\` to user-fact namespaces.`,
            );
          }
        }
        const notifyOn = liveCfg.notifyOn ?? "interrupt-only";
        const interruptWhen = liveCfg.interruptWhen ?? (() => true);
        const watched = new Set(liveCfg.keys);
        // The system's facts $store exposes a key-scoped subscribe via
        // the same shape the breakpoint + approval waiters elsewhere
        // in this file use. We re-use that surface without touching
        // the bridge primitive itself.
        const store = (
          liveCfg.system as unknown as {
            facts: {
              $store: {
                subscribe?: (
                  keys: readonly string[],
                  listener: () => void,
                ) => () => void;
                toObject?: () => Record<string, unknown>;
              };
            };
          }
        ).facts.$store;
        if (typeof store?.subscribe === "function") {
          let lastSnapshot: Record<string, unknown> = store.toObject?.() ?? {};
          liveContextUnsub = store.subscribe(liveCfg.keys, () => {
            if (closed) return;
            const current = store.toObject?.() ?? {};
            const changed: string[] = [];
            for (const k of liveCfg.keys) {
              if (current[k] !== lastSnapshot[k]) changed.push(k);
            }
            lastSnapshot = current;
            if (changed.length === 0) return;
            const watchedChanged = changed.filter((k) => watched.has(k));
            if (watchedChanged.length === 0) return;
            // — run `interruptWhen` FIRST so `onContextUpdate`
            // can observe the interruption decision before the chunk
            // emits — matches the documented contract on
            // `LiveContextOptions.onContextUpdate` ("fired AFTER the
            // interruptWhen predicate runs but BEFORE the chunk
            // emits"). The previous order let consumer-supplied
            // callbacks fire blindly.
            //
            // Both callbacks are wrapped in try/catch: a throw inside
            // `interruptWhen` or `onContextUpdate` used to propagate
            // back through `notifyKey` → `flush` → the source's
            // publish handler, killing the publisher entirely. The
            // try/catch confines the failure to a console.error and
            // continues the notify cycle so downstream listeners
            // (audit-ledger, logging) still fire.
            let shouldInterrupt = false;
            try {
              shouldInterrupt = interruptWhen(current as any, watchedChanged);
            } catch (err) {
              // eslint-disable-next-line no-console
              console.error(
                "[Directive] liveContext.interruptWhen threw — treating as non-interrupt",
                err,
              );
              shouldInterrupt = false;
            }
            try {
              liveCfg.onContextUpdate?.(watchedChanged);
            } catch (err) {
              // eslint-disable-next-line no-console
              console.error(
                "[Directive] liveContext.onContextUpdate threw",
                err,
              );
            }
            if (shouldInterrupt) {
              pushChunk({
                type: "interrupted",
                reason: "liveContext.interruptWhen",
                partialOutput: accumulatedOutput,
                changedKeys: watchedChanged,
              });
              abortController.abort();
            } else if (notifyOn === "all-changes") {
              pushChunk({
                type: "context_updated",
                changedKeys: watchedChanged,
              });
            }
          });
        }
      }

      const tearDownLiveContext = (): void => {
        if (liveContextUnsub) {
          liveContextUnsub();
          liveContextUnsub = null;
        }
        liveContextTeardowns.delete(tearDownLiveContext);
      };
      // `interrupt()` deliberately leaves this subscription attached after the
      // stream itself is gone, so `destroy()` cannot reach it through
      // `liveStreams` any more. Keep it reachable here instead.
      if (liveContextUnsub) {
        liveContextTeardowns.add(tearDownLiveContext);
      }

      // Whether the run has reached its own end – either outcome. Set inside
      // the run itself rather than from a `.then`, so a shutdown issued in the
      // same tick as the run's completion cannot see a stale `false`.
      let runSettled = false;
      // Rejects the caller's `result` when the stream is torn down and the run
      // is still going. A runner is handed an `AbortSignal`, but nothing
      // obliges it to honor one: aborting and closing released consumers
      // parked on the iterator and left `result` pending forever, so a
      // graceful shutdown waiting on it never finished. Rejecting with the
      // signal's own reason gives that caller exactly what a signal-honoring
      // runner would have given them.
      let rejectResult: ((reason: unknown) => void) | undefined;
      const shutdownRejection = new Promise<never>((_resolve, reject) => {
        rejectResult = reject;
      });
      // Nothing awaits this until the race below, and a stream torn down after
      // its run settled never reaches the race at all.
      shutdownRejection.catch(() => {});

      // Everything the caller's `abort()` does, and what `destroy()` calls on
      // any stream still open. Registered before the run starts so a stream
      // that fails on its first tick is still reachable.
      const shutdownStream = (): void => {
        abortController.abort();
        tearDownLiveContext();
        closeStream();
        if (!runSettled) {
          rejectResult?.(
            abortController.signal.reason ??
              new Error(
                "[Directive] Stream was shut down before the run settled.",
              ),
          );
        }
      };
      streamHandle.shutdown = shutdownStream;
      liveStreams.add(streamHandle);

      // Run the agent with streaming callbacks
      const runPromise = (async (): Promise<RunResult<T>> => {
        pushChunk({
          type: "progress",
          phase: "starting",
          message: "Running input guardrails",
        });

        try {
          // Run input guardrails first with retry support
          let processedInput = input;
          const inputGuardrails = (guardrails.input ?? []).map((g, i) =>
            normalizeGuardrail(g, i, "input"),
          );
          for (const guardrail of inputGuardrails) {
            const { name } = guardrail;
            const context = {
              agentName: agent.name,
              input: processedInput,
              facts: system.facts.$store.toObject(),
            };
            const result = await executeGuardrailWithRetry(
              guardrail,
              { input: processedInput, agentName: agent.name },
              context,
            );
            if (!result.passed) {
              pushChunk({
                type: "guardrail_triggered",
                guardrailName: name,
                reason: result.reason ?? "Input validation failed",
                partialOutput: accumulatedOutput,
                stopped: true,
              });
              throw new GuardrailError({
                code: "INPUT_GUARDRAIL_FAILED",
                message: `Input guardrail "${name}" failed: ${result.reason}`,
                guardrailName: name,
                guardrailType: "input",
                userMessage: result.reason ?? "Input validation failed",
                agentName: agent.name,
                input: processedInput,
              });
            }
            if (result.transformed !== undefined) {
              processedInput = result.transformed as string;
            }
          }

          pushChunk({
            type: "progress",
            phase: "generating",
            message: "Starting agent",
          });

          // Same timeline entry `run` writes, at the same point – after input
          // guardrails pass and before the runner is invoked. Stream chunks
          // are consumed once and then gone, so without this a streamed run
          // left nothing behind for anyone reconstructing it afterwards, while
          // the multi-agent orchestrator's streaming path recorded it all
          // along. Written verbatim so an entry cannot be traced back to the
          // path that produced it.
          if (timeline) {
            timeline.record({
              type: "agent_start",
              timestamp: Date.now(),
              agentId: agent.name,
              snapshotId: null,
              inputLength: processedInput.length,
              modelId: agent.model ?? undefined,
              ...(agent.instructions
                ? {
                    instructions: agent.instructions.slice(
                      0,
                      MAX_VERBOSE_LENGTH,
                    ),
                  }
                : {}),
              input: processedInput.slice(0, MAX_VERBOSE_LENGTH),
            });
          }

          // Update state
          system.batch(() => {
            const currentAgent = getAgentState(system.facts);
            setAgentState(system.facts, {
              ...currentAgent,
              status: "running",
              currentAgent: agent.name,
              input: processedInput,
              startedAt: Date.now(),
            });
          });

          // Run agent with streaming callbacks and retry support. The runner
          // is the configured one – structured output and the circuit breaker
          // included – so a streamed run is gated and validated exactly like a
          // buffered one.
          const agentCall = executeAgentWithRetry<T>(
            buildEffectiveRunner(),
            agent,
            processedInput,
            {
              signal: abortController.signal,
              onToken: handleDelta,
              // Every wrapper that re-invokes the runner – the schema retry
              // above, and any `withRetry`/`withFallback` the caller composed
              // around their own runner – reports the boundary here.
              onStreamRestart: beginGeneration,
              onMessage: (message) => {
                const currentConversation = getConversation(system.facts);
                setConversation(system.facts, [
                  ...currentConversation,
                  message,
                ]);
                pushChunk({ type: "message", message });

                if (message.role === "assistant" && message.content) {
                  // Real deltas for this message already landed on the stream
                  // and in `accumulatedOutput`. Synthesizing a whole-message
                  // token chunk on top of them would deliver the response
                  // twice. Measured per message rather than per run, so a
                  // later turn that arrives without deltas still gets one.
                  const deltasForThisMessage =
                    deltaCount - deltasAttributedToMessages;
                  deltasAttributedToMessages = deltaCount;
                  if (deltasForThisMessage > 0) {
                    return;
                  }

                  // Approximate token counting from content
                  const newTokens = Math.ceil(message.content.length / 4);
                  tokenCount += newTokens;
                  deltaCount++;
                  deltasAttributedToMessages = deltaCount;
                  appendToAccumulated(message.content);
                  pushChunk({
                    type: "token",
                    data: message.content,
                    deltaCount,
                    generation,
                    tokenCount,
                  });
                }
              },
              onToolCall: async (toolCall) => {
                pushChunk({
                  type: "tool_start",
                  tool: toolCall.name,
                  toolCallId: toolCall.id,
                  arguments: toolCall.arguments,
                });

                // Run tool call guardrails with retry support
                const toolCallGuardrails = (guardrails.toolCall ?? []).map(
                  (g, i) => normalizeGuardrail(g, i, "toolCall"),
                );
                for (const guardrail of toolCallGuardrails) {
                  const { name } = guardrail;
                  const context = {
                    agentName: agent.name,
                    input: processedInput,
                    facts: system.facts.$store.toObject(),
                  };
                  const guardResult = await executeGuardrailWithRetry(
                    guardrail,
                    { toolCall, agentName: agent.name, input: processedInput },
                    context,
                  );
                  if (!guardResult.passed) {
                    pushChunk({
                      type: "guardrail_triggered",
                      guardrailName: name,
                      reason: guardResult.reason ?? "Tool call blocked",
                      partialOutput: accumulatedOutput,
                      stopped: true,
                    });
                    throw new GuardrailError({
                      code: "TOOL_CALL_GUARDRAIL_FAILED",
                      message: `Tool call guardrail "${name}" failed: ${guardResult.reason}`,
                      guardrailName: name,
                      guardrailType: "toolCall",
                      userMessage: guardResult.reason ?? "Tool call blocked",
                      data: { toolCall },
                      agentName: agent.name,
                      input: processedInput,
                    });
                  }
                }

                // Check if approval is needed
                if (!autoApproveToolCalls) {
                  const approvalId = `tool-${toolCall.id}`;
                  pushChunk({
                    type: "approval_required",
                    requestId: approvalId,
                    toolName: toolCall.name,
                  });

                  const approvalRequest: ApprovalRequest = {
                    id: approvalId,
                    type: "tool_call",
                    agentName: agent.name,
                    description: `Tool call: ${toolCall.name}`,
                    data: toolCall,
                    requestedAt: Date.now(),
                  };

                  system.batch(() => {
                    const currentApproval = getApprovalState(system.facts);
                    setApprovalState(system.facts, {
                      ...currentApproval,
                      pending: [...currentApproval.pending, approvalRequest],
                    });
                  });

                  onApprovalRequest?.(approvalRequest);
                  await waitForApproval(approvalId, abortController.signal);
                  pushChunk({
                    type: "approval_resolved",
                    requestId: approvalId,
                    approved: true,
                  });
                }

                // Identical to the write `run` performs, cap included. The
                // streaming path used to append without bounding, so a long
                // streamed session grew the fact forever and a consumer
                // reading it could tell which path had produced it.
                const currentToolCalls = getToolCalls(system.facts);
                const updatedToolCalls = [...currentToolCalls, toolCall];
                setToolCalls(
                  system.facts,
                  updatedToolCalls.length > MAX_TOOL_CALLS
                    ? updatedToolCalls.slice(-MAX_TOOL_CALLS)
                    : updatedToolCalls,
                );

                if (toolCall.result) {
                  pushChunk({
                    type: "tool_end",
                    tool: toolCall.name,
                    toolCallId: toolCall.id,
                    result: toolCall.result,
                  });
                }
              },
            },
            // Each retry re-invokes the runner and replays the response from
            // the beginning, so the consumer needs a boundary between the two.
            agentRetry
              ? {
                  ...agentRetry,
                  onRetry: (attempt, error, delayMs) => {
                    beginGeneration("retry");
                    agentRetry.onRetry?.(attempt, error, delayMs);
                  },
                }
              : undefined,
          );

          let result: RunResult<T>;
          try {
            result = await agentCall;
          } catch (err) {
            // Charge what the provider delivered before it failed. The
            // guardrails and the breakpoint below can throw too, which is why
            // this sits against the call rather than after them.
            accrueTokenUsage(
              tokensForBudget(processedInput, undefined, realDeltaChars),
            );

            throw err;
          }
          accrueTokenUsage(
            tokensForBudget(processedInput, result, realDeltaChars),
          );

          reportIfRunnerIgnoredOnToken(
            agent.name,
            streamRequested,
            realDeltaCount,
            result.output,
          );

          // Run output guardrails
          pushChunk({
            type: "progress",
            phase: "finishing",
            message: "Running output guardrails",
          });

          const outputGuardrails = (guardrails.output ?? []).map((g, i) =>
            normalizeGuardrail(g, i, "output"),
          );
          for (const guardrail of outputGuardrails) {
            const { name } = guardrail;
            const context = {
              agentName: agent.name,
              input: processedInput,
              facts: system.facts.$store.toObject(),
            };
            const guardResult = await executeGuardrailWithRetry(
              guardrail,
              {
                output: result.output,
                agentName: agent.name,
                input: processedInput,
                messages: result.messages,
              },
              context,
            );
            if (!guardResult.passed) {
              pushChunk({
                type: "guardrail_triggered",
                guardrailName: name,
                reason: guardResult.reason ?? "Output validation failed",
                partialOutput:
                  typeof result.output === "string" ? result.output : "",
                stopped: true,
              });
              throw new GuardrailError({
                code: "OUTPUT_GUARDRAIL_FAILED",
                message: `Output guardrail "${name}" failed: ${guardResult.reason}`,
                guardrailName: name,
                guardrailType: "output",
                userMessage: guardResult.reason ?? "Output validation failed",
                agentName: agent.name,
                input: processedInput,
              });
            }
            if (guardResult.transformed !== undefined) {
              (result as { output: unknown }).output = guardResult.transformed;
            }
          }

          // The closing half of the pair `run` writes, recorded after output
          // guardrails have had their chance to transform the output so the
          // entry describes what the caller actually received.
          if (timeline) {
            const outputStr =
              typeof result.output === "string"
                ? result.output
                : JSON.stringify(result.output);
            timeline.record({
              type: "agent_complete",
              timestamp: Date.now(),
              agentId: agent.name,
              snapshotId: null,
              outputLength: outputStr?.length ?? 0,
              totalTokens: result.totalTokens,
              inputTokens: result.tokenUsage?.inputTokens ?? 0,
              outputTokens: result.tokenUsage?.outputTokens ?? 0,
              durationMs: Date.now() - startTime,
              modelId: agent.model ?? undefined,
              output: outputStr?.slice(0, MAX_VERBOSE_LENGTH),
            });
          }

          // Update final state
          system.batch(() => {
            const currentAgent = getAgentState(system.facts);
            setAgentState(system.facts, {
              ...currentAgent,
              status: "completed",
              output: result.output,
              // Tokens were accrued when the call ended, the same way the
              // buffered path accrues them.
              turnCount: currentAgent.turnCount + result.messages.length,
              completedAt: Date.now(),
            });
          });

          const duration = Date.now() - startTime;
          pushChunk({
            type: "done",
            totalTokens: result.totalTokens,
            duration,
            droppedTokens: droppedChunks,
          });
          closeStream();

          return result;
        } catch (error) {
          pushChunk({
            type: "error",
            error: error instanceof Error ? error : new Error(String(error)),
            // A run that dropped chunks and then failed reported nothing about
            // the loss, because only `done` carried the figure.
            droppedTokens: droppedChunks,
          });
          closeStream();
          throw error;
        } finally {
          runSettled = true;
        }
      })();

      // The run itself, or the teardown, whichever reaches an end first. On
      // every path but a runner that ignores its signal, the run wins.
      const resultPromise = Promise.race([runPromise, shutdownRejection]);

      // Prevent unhandled rejection if caller only consumes stream (not .result)
      runPromise.catch(() => {});
      resultPromise.catch(() => {});

      // Create async iterator
      const stream: AsyncIterable<OrchestratorStreamChunk> = {
        [Symbol.asyncIterator](): AsyncIterator<OrchestratorStreamChunk> {
          return {
            async next(): Promise<IteratorResult<OrchestratorStreamChunk>> {
              if (chunks.size > 0) {
                return { done: false, value: chunks.shift()! };
              }
              if (closed) {
                return { done: true, value: undefined };
              }

              return new Promise<IteratorResult<OrchestratorStreamChunk>>(
                (resolve) => {
                  waiters.push((chunk) => {
                    if (chunk === null) {
                      resolve({ done: true, value: undefined });
                    } else {
                      resolve({ done: false, value: chunk });
                    }
                  });
                },
              );
            },
          };
        },
      };

      // Track whether the abort came from interrupt() — if so, the
      // resultPromise.finally MUST NOT tear down the liveContext
      // subscription. The whole differentiator of interrupt vs abort
      // is that interrupt cancels the LLM run but keeps the
      // subscription alive so the next caller-driven prompt continues
      // against fresh facts. Without this flag the abort triggers the
      // resultPromise's catch path → reject → finally → tearDown, and
      // the subscription dies anyway.
      let interruptInitiated = false;

      // .finally returns a new promise that re-rejects when resultPromise
      // rejects; swallow with .catch so a rejected resultPromise (e.g. a
      // guardrail block) doesn't surface as an unhandled rejection when
      // the caller only consumes the stream side of the contract.
      runPromise
        .finally(() => {
          if (!interruptInitiated) {
            tearDownLiveContext();
          }
        })
        .catch(() => {});

      return {
        stream,
        result: resultPromise,
        abort: shutdownStream,
        getStats: (): StreamStats => ({
          bufferedChunks: chunks.size,
          droppedChunks,
          ...(firstTokenAt !== undefined
            ? { timeToFirstTokenMs: firstTokenAt - startTime }
            : {}),
          deltaCount,
          generation,
          restarts,
          closed,
        }),
        interrupt: (reason?: string) => {
          // RFC 0005: distinct from `abort()` — cancel the in-flight
          // LLM run but leave `liveContext` subscriptions alive so
          // the next caller-driven prompt continues against fresh
          // facts. The interrupted chunk lands with the reason if
          // provided.
          //
          // Set the interrupt flag BEFORE aborting so the
          // resultPromise.finally above sees it and skips
          // tearDownLiveContext. The caller is responsible for
          // either kicking off a new runStream (against the live
          // subscription) or calling abort() to fully tear down.
          interruptInitiated = true;
          pushChunk({
            type: "interrupted",
            reason: reason ?? "caller.interrupt",
            partialOutput: accumulatedOutput,
            changedKeys: [],
          });
          abortController.abort();
          // Everything `abort()` does about settling, which `interrupt` did
          // not do at all: a runner that ignores its signal left `result`
          // pending forever, the handle in `liveStreams`, and
          // `getActiveStreamCount()` counting a stream nobody could reach.
          // The multi-agent orchestrator's `interrupt` has always mapped to a
          // full shutdown; the only thing kept alive here is the liveContext
          // subscription, which is the whole point of the method.
          closeStream();
          if (!runSettled) {
            rejectResult?.(
              abortController.signal.reason ??
                new Error("[Directive] Stream was interrupted."),
            );
          }
        },
      };
    },

    async waitForIdle(timeoutMs?: number): Promise<void> {
      const isIdle = () => getAgentState(system.facts).status !== "running";
      if (isIdle()) {
        return;
      }

      const start = Date.now();
      while (!isIdle()) {
        if (timeoutMs !== undefined && Date.now() - start > timeoutMs) {
          throw new Error("[Directive Orchestrator] waitForIdle timed out");
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    },

    approve(requestId: string): void {
      system.batch(() => {
        const approval = getApprovalState(system.facts);
        if (!approval.pending.some((r) => r.id === requestId)) {
          if (debug)
            console.debug(
              `[Directive] approve() ignored: no pending request "${requestId}"`,
            );

          return;
        }
        const MAX_APPROVAL_HISTORY = 200;
        const approved = [...approval.approved, requestId];
        setApprovalState(system.facts, {
          ...approval,
          pending: approval.pending.filter((r) => r.id !== requestId),
          approved:
            approved.length > MAX_APPROVAL_HISTORY
              ? approved.slice(-MAX_APPROVAL_HISTORY)
              : approved,
        });
      });
    },

    reject(requestId: string, reason?: string): void {
      system.batch(() => {
        const approval = getApprovalState(system.facts);
        if (!approval.pending.some((r) => r.id === requestId)) {
          if (debug)
            console.debug(
              `[Directive] reject() ignored: no pending request "${requestId}"`,
            );

          return;
        }
        if (reason && debug) {
          console.debug(`[Directive] Request ${requestId} rejected: ${reason}`);
        }
        const rejectedRequest: RejectedRequest = {
          id: requestId,
          reason,
          rejectedAt: Date.now(),
        };
        const MAX_REJECTION_HISTORY = 200;
        const rejected = [...approval.rejected, rejectedRequest];
        setApprovalState(system.facts, {
          ...approval,
          pending: approval.pending.filter((r) => r.id !== requestId),
          rejected:
            rejected.length > MAX_REJECTION_HISTORY
              ? rejected.slice(-MAX_REJECTION_HISTORY)
              : rejected,
        });
      });
    },

    pause(): void {
      const currentAgent = getAgentState(system.facts);
      setAgentState(system.facts, {
        ...currentAgent,
        status: "paused",
      });
    },

    resume(): void {
      const agent = getAgentState(system.facts);
      if (agent.status === "paused") {
        setAgentState(system.facts, {
          ...agent,
          status: agent.currentAgent ? "running" : "idle",
        });
      }
    },

    reset(): void {
      system.batch(() => {
        setAgentState(system.facts, {
          status: "idle",
          currentAgent: null,
          input: null,
          output: null,
          error: null,
          tokenUsage: 0,
          turnCount: 0,
          startedAt: null,
          completedAt: null,
        });
        setApprovalState(system.facts, {
          pending: [],
          approved: [],
          rejected: [],
        });
        setConversation(system.facts, []);
        setToolCalls(system.facts, []);
        setBreakpointState(system.facts, {
          pending: [],
          resolved: [],
          cancelled: [],
        });
        setBridgeFact(system.facts, "__budgetWarningFired", false);
      });
      breakpointModifications.clear();
      breakpointCancelReasons.clear();
    },

    async checkpoint(cpOptions?: { label?: string }): Promise<Checkpoint> {
      const agentState = getAgentState(system.facts);
      if (agentState.status === "running") {
        throw new Error("[Directive] Cannot checkpoint while agent is running");
      }
      if (!hasFeature(system, historyFeature)) {
        throw new Error(
          "[Directive] Checkpointing requires history. Set `debug: true` in orchestrator options.",
        );
      }

      const cp: Checkpoint = {
        version: 1,
        id: createCheckpointId(),
        createdAt: new Date().toISOString(),
        label: cpOptions?.label,
        systemExport: system.history.export(),
        timelineExport: timeline?.export() ?? null,
        localState: { type: "single" },
        memoryExport: memory ? ((memory as any).export?.() ?? null) : null,
        orchestratorType: "single",
      };

      if (checkpointStore) {
        await checkpointStore.save(cp);
      }

      return cp;
    },

    restore(cp: Checkpoint, restoreOpts?: { restoreTimeline?: boolean }): void {
      if (!validateCheckpoint(cp)) {
        throw new Error("[Directive] Invalid checkpoint data");
      }
      if (cp.orchestratorType !== "single") {
        throw new Error(
          "[Directive] Cannot restore multi-agent checkpoint in single-agent orchestrator",
        );
      }
      if (!hasFeature(system, historyFeature)) {
        throw new Error(
          "[Directive] Restoring a checkpoint requires history. Set `debug: true` in orchestrator options.",
        );
      }

      system.history.import(cp.systemExport);

      if (
        restoreOpts?.restoreTimeline !== false &&
        cp.timelineExport &&
        timeline
      ) {
        timeline.import(cp.timelineExport);
      }

      if (cp.memoryExport !== null && memory && (memory as any).import) {
        (memory as any).import(cp.memoryExport);
      }
    },

    resumeBreakpoint(
      id: string,
      modifications?: BreakpointModifications,
    ): void {
      if (modifications) {
        breakpointModifications.set(id, modifications);
      }
      system.batch(() => {
        const bpState = getBreakpointState(system.facts);
        const resolved = [...bpState.resolved, id];
        setBreakpointState(system.facts, {
          ...bpState,
          pending: bpState.pending.filter((r) => r.id !== id),
          resolved:
            resolved.length > MAX_BREAKPOINT_HISTORY
              ? resolved.slice(-MAX_BREAKPOINT_HISTORY)
              : resolved,
        });
      });
    },

    cancelBreakpoint(id: string, reason?: string): void {
      if (reason) {
        breakpointCancelReasons.set(id, reason);
      }
      system.batch(() => {
        const bpState = getBreakpointState(system.facts);
        const cancelled = [...bpState.cancelled, id];
        setBreakpointState(system.facts, {
          ...bpState,
          pending: bpState.pending.filter((r) => r.id !== id),
          cancelled:
            cancelled.length > MAX_BREAKPOINT_HISTORY
              ? cancelled.slice(-MAX_BREAKPOINT_HISTORY)
              : cancelled,
        });
      });
    },

    getPendingBreakpoints(): BreakpointRequest[] {
      const bpState = getBreakpointState(system.facts);

      return [...bpState.pending];
    },

    getActiveStreamCount(): number {
      return liveStreams.size;
    },

    destroy(): void {
      // Streams still open at this point have consumers parked on the
      // iterator and a provider request still running. Abort each so the
      // request stops costing money, and close it so a `for await` observes
      // the stream ending instead of waiting forever. Iterate a copy – each
      // shutdown removes its own entry.
      for (const handle of [...liveStreams]) {
        handle.shutdown();
      }
      liveStreams.clear();
      // An interrupted stream keeps its `liveContext` subscription on purpose;
      // shutting the orchestrator down is where it finally goes.
      for (const tearDown of [...liveContextTeardowns]) {
        tearDown();
      }
      liveContextTeardowns.clear();
      system.destroy();
    },
  };

  return orchestrator;
}
