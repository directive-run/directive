import { createSystem } from "@directive-run/core";
import { counter } from "./counter";

const isDev = process.env.NODE_ENV !== "production";
const zeroConfig = isDev;
// TODO(directive-2): `zeroConfig: isDev` is not a literal; zeroConfig no longer turns on history in development; add `history: history()` from "@directive-run/core/history" where you relied on it
export const a = createSystem({ module: counter, zeroConfig: isDev });
// TODO(directive-2): `zeroConfig` is not a literal; zeroConfig no longer turns on history in development; add `history: history()` from "@directive-run/core/history" where you relied on it
export const b = createSystem({ module: counter, zeroConfig });
