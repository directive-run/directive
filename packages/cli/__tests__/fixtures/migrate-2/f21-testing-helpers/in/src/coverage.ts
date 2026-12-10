import { createSystem } from "@directive-run/core";
import { createCoverageTracker } from "@directive-run/core/testing";
import { counter } from "./counter";

const system = createSystem({ module: counter });
const coverage = createCoverageTracker(system);
