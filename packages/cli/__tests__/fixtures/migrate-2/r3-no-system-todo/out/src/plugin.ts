// TODO(directive-2): the system passed in as `system` uses observe; every createSystem whose system reaches here needs `observe: observe()` from "@directive-run/core/observe"
export function watch(system: any, cb: (e: unknown) => void) {
  return system.observe(cb);
}
