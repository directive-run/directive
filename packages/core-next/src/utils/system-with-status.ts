/**
 * System with Status Plugin Helper
 *
 * Convenience function for creating a system with status tracking enabled.
 */

import { createSystem } from "../api/system.js";
import type { FeatureOptions } from "../types/features.js";
import type {
  ErrorBoundaryConfig,
  HistoryOption,
  ModuleDef,
  ModuleSchema,
  Plugin,
  SingleModuleSystem,
  TraceOption,
} from "../types/index.js";
import { createRequirementStatusPlugin } from "./requirement-status.js";

/**
 * Options for createSystemWithStatus: createSystem's single-module options,
 * feature imports included (meta, inspect, observe, distributable, history,
 * trace),
 * each passed through as given.
 */
export interface CreateSystemWithStatusOptions<M extends ModuleSchema>
  extends FeatureOptions {
  /** The module to use for the system */
  module: ModuleDef<M>;
  /** Additional plugins to include alongside the status plugin */
  plugins?: Plugin<any>[];
  /** `history()` from "@directive-run/core/history"; absent, false or null is off */
  history?: HistoryOption;
  /** `trace()` from "@directive-run/core/trace"; absent, false or null is off */
  trace?: TraceOption;
  /** Error boundary configuration */
  errorBoundary?: ErrorBoundaryConfig;
  /** Tick interval in milliseconds */
  tickMs?: number;
  /** Enable zero-config mode */
  zeroConfig?: boolean;
  /** Initial facts to set on the system */
  initialFacts?: Record<string, any>;
}

/** Return type for createSystemWithStatus */
export interface SystemWithStatus<M extends ModuleSchema> {
  /**
   * The Directive system instance.
   * This is a SingleModuleSystem - use system.facts, system.dispatch(), etc.
   */
  system: SingleModuleSystem<M>;
  /** The status plugin for use with useRequirementStatus hooks */
  statusPlugin: ReturnType<typeof createRequirementStatusPlugin>;
}

/**
 * Create a Directive system with a status plugin pre-configured.
 *
 * This is a convenience wrapper around `createSystem` and `createRequirementStatusPlugin`
 * that handles the wiring automatically. The status plugin is added to the system's
 * plugins array so it receives lifecycle events.
 *
 * @param options - System configuration options
 * @returns An object containing both the system and the statusPlugin
 *
 * @example
 * ```tsx
 * import { createSystemWithStatus } from '@directive-run/core';
 * import { useRequirementStatus, useFact } from '@directive-run/react';
 *
 * // Simple setup - no provider needed
 * const { system, statusPlugin } = createSystemWithStatus({
 *   module: myModule,
 * });
 * system.start();
 *
 * function App() {
 *   const data = useFact(system, "data");
 *   return <LoadingIndicator />;
 * }
 *
 * function LoadingIndicator() {
 *   const status = useRequirementStatus(statusPlugin, "FETCH_DATA");
 *   if (status.isLoading) return <Spinner />;
 *   if (status.hasError) return <Error message={status.lastError?.message} />;
 *   return <Content />;
 * }
 * ```
 */
export function createSystemWithStatus<M extends ModuleSchema>(
  options: CreateSystemWithStatusOptions<M>,
): SystemWithStatus<M> {
  // Create the status plugin
  const statusPlugin = createRequirementStatusPlugin();

  // Every other option, feature imports included, passes through as given;
  // the status plugin joins the caller's plugins.
  const { plugins = [], ...rest } = options;
  const system = createSystem({
    ...rest,
    plugins: [...plugins, statusPlugin.plugin] as Plugin<any>[],
  } as any);

  return {
    // The system returned by createSystem with a single module is a SingleModuleSystem
    system: system as SingleModuleSystem<M>,
    statusPlugin,
  };
}
