import { ModuleController, useDirective } from "./local";

declare const host: any;
declare const mod: any;

// Same names, not from a Directive adapter: nothing to rewrite.
export const c = new ModuleController(host, mod, { history: { maxSnapshots: 50 } });
export const e = useDirective(mod, { history: true });
