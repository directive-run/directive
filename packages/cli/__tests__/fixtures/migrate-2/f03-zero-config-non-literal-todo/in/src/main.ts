import { createSystem } from "@directive-run/core";
import { counter } from "./counter";

const isDev = process.env.NODE_ENV !== "production";
const zeroConfig = isDev;
export const a = createSystem({ module: counter, zeroConfig: isDev });
export const b = createSystem({ module: counter, zeroConfig });
