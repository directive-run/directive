import { history } from "@directive-run/core/history";
import { trace } from "@directive-run/core/trace";
import { ModuleController, createModuleController } from "@directive-run/lit";
import { useDirective } from "@directive-run/vue";
import { useQuerySystem } from "@directive-run/react";
import { mod } from "./mod";

declare const host: any;

const config = { trace: trace(), zeroConfig: false };

export const c = new ModuleController(host, mod, { history: history({ maxSnapshots: 50 }) });
export const d = createModuleController(host, mod, config);
export const e = useDirective(mod, { history: history(), status: true });
export const q = useQuerySystem({ facts: {}, history: history() });
