import { createSystem } from "@directive-run/core";
import { createCoverageTracker } from "@directive-run/core/testing";
import { counter } from "./counter";
import { inspect } from "@directive-run/core/inspect";
import { observe } from "@directive-run/core/observe";

const system = createSystem({ module: counter, inspect: inspect(), observe: observe() });
const coverage = createCoverageTracker(system);
