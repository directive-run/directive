export function loadModule(): unknown {
  return (globalThis as { remoteModule?: unknown }).remoteModule;
}
