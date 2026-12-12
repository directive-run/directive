import { createModule, createSystem, t } from "@directive-run/core";
import { dynamic } from "@directive-run/core/dynamic";
import { predicates } from "@directive-run/core/predicates";

const counter = createModule("c", {
  schema: { facts: { n: t.number() }, derivations: {} },
  init: (f) => {
    f.n = 1;
  },
});

// Each system reaches its dynamic members only through a cast container:
// 2.0 still needs dynamic() on it, exactly as for the uncast form.
export const asAny = createSystem({
  module: counter,
  predicates: predicates(),
  dynamic: dynamic(),
});
(asAny.derive as any).register("answer", { compute: 42 });

export const asUnknown = createSystem({ module: counter, dynamic: dynamic() });
(asUnknown.constraints as unknown as Record<string, any>).unregister("gone");

export const satisfied = createSystem({ module: counter, dynamic: dynamic() });
(satisfied.resolvers satisfies object as any).call("fetch", {});

export const parens = createSystem({ module: counter, dynamic: dynamic() });
(parens.effects).assign("log", { run: () => {} });

export const nonNull = createSystem({ module: counter, dynamic: dynamic() });
nonNull.derive!.unregister("answer");

export const angle = createSystem({ module: counter, dynamic: dynamic() });
(<any>angle.resolvers).register("r", { resolve: async () => {} });

export const angleSys = createSystem({ module: counter, dynamic: dynamic() });
(<any>angleSys).derive.unregister("answer");
