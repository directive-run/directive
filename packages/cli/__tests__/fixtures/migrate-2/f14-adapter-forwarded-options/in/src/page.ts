import { ModuleController, createModuleController } from "@directive-run/lit";
import { useDirective } from "@directive-run/vue";
import { useQuerySystem } from "@directive-run/react";
import { mod } from "./mod";

declare const host: any;

const config = { trace: true, zeroConfig: false };

export const c = new ModuleController(host, mod, { history: { maxSnapshots: 50 } });
export const d = createModuleController(host, mod, config);
export const e = useDirective(mod, { history: true, status: true });
export const q = useQuerySystem({ facts: {}, history: true });
