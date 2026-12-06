import { createSystem } from "@directive-run/core";
import { alarm } from "./alarm";

export const system = createSystem({ modules: { alarm } });
