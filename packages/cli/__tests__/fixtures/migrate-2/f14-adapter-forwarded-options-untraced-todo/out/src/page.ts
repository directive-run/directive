import { ModuleController } from "@directive-run/lit";
import { useDirective } from "@directive-run/solid";
import { useDirectiveRef } from "@directive-run/react";

declare const host: any;

export function attach(mod: any, opts: any) {
  // A module where react takes a module or options: nothing to flag.
  useDirectiveRef(mod);
  useDirective(mod, undefined);
  // TODO(directive-2): useDirective options `opts` are not an object literal the codemod can read; if they set history, trace or zeroConfig, 2.0 takes history() / trace() from "@directive-run/core/history" / "@directive-run/core/trace"
  useDirective(mod, opts);
  // TODO(directive-2): ModuleController options `opts` are not an object literal the codemod can read; if they set history, trace or zeroConfig, 2.0 takes history() / trace() from "@directive-run/core/history" / "@directive-run/core/trace"
  return new ModuleController(host, mod, opts);
}
