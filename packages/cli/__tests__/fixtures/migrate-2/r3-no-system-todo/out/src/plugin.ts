export function watch(system: any, cb: (e: unknown) => void) {
  // TODO(directive-2): observe needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
  return system.observe(cb);
}
