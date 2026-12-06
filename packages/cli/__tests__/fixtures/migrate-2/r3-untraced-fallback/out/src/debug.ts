// TODO(directive-2): the system passed in as `system` uses inspect; every createSystem whose system reaches here needs `inspect: inspect()` from "@directive-run/core/inspect"
export function dump(system: any) {
  return system.inspect();
}
