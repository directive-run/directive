import { pick } from "./system";

const system = pick(true);
// TODO(directive-2): inspect needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
system.inspect();
