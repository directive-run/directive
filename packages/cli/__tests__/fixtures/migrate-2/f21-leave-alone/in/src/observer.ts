import { createTestObserver, createTestSystem, settleWithFakeTimers } from "@directive-run/core/testing";
import { counter } from "./counter";

const system = createTestSystem({ module: counter });
const observer = createTestObserver(system);
await settleWithFakeTimers(system, () => {});
