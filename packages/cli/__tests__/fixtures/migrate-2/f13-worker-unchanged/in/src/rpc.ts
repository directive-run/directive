export function registerWorkerModule(name: string, mod: unknown): void {
  (globalThis as Record<string, unknown>)[name] = mod;
}

export function handleWorkerMessages(): void {}
