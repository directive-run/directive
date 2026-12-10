import { createSystem } from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import { observe } from "@directive-run/core/observe";
import { createCoverageTracker } from "@directive-run/core/testing";
import { counter } from "./counter";

const system = createSystem({
  module: counter,
  inspect: inspect(),
  observe: observe(),
});
const coverage = createCoverageTracker(system);
