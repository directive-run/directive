import { createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { defaults } from "./defaults";

export function makeSystem(extra: { history?: boolean }) {
  // TODO(directive-2): `...extra` in createSystem options cannot be checked; if it carries history, trace or zeroConfig, 2.0 takes history() / trace() feature values
  return createSystem({ module: counter, ...extra });
}
// TODO(directive-2): `...defaults` in createSystem options cannot be checked; if it carries history, trace or zeroConfig, 2.0 takes history() / trace() feature values
export const a = createSystem({ module: counter, ...defaults });
