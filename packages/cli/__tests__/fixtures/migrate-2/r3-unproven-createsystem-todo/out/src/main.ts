import { t } from "@directive-run/core";
import { createSystem } from "./factory";

export const shape = t.number();
// TODO(directive-2): cannot prove this `createSystem` is Directive's createSystem; if it is, 2.0 takes history()/trace() feature values instead of `history: true`/`trace: true`, and the members it uses need their features
export const system = createSystem({ history: true });
