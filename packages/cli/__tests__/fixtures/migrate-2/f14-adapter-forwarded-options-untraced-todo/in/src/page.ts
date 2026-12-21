import { ModuleController } from "@directive-run/lit";
import { useDirective } from "@directive-run/solid";
import { useDirectiveRef } from "@directive-run/react";

declare const host: any;

export function attach(mod: any, opts: any) {
  // A module where react takes a module or options: nothing to flag.
  useDirectiveRef(mod);
  useDirective(mod, undefined);
  useDirective(mod, opts);
  return new ModuleController(host, mod, opts);
}
