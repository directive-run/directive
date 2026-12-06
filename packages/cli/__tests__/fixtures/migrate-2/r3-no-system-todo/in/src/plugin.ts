export function watch(system: any, cb: (e: unknown) => void) {
  return system.observe(cb);
}
