import { t } from "@directive-run/core";
import { createSystem } from "./factory";

export const shape = t.number();
export const system = createSystem({ history: true });
