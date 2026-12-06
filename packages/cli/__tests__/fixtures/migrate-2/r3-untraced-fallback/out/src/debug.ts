export function dump(system: any) {
  // TODO(directive-2): inspect needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
  return system.inspect();
}
