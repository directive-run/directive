import { createModule, createSystem, t } from "@directive-run/core";
import { source } from "@directive-run/core/source";

function withSources(sources: Record<string, unknown>, id = "m") {
  return createModule(id, {
    schema: { facts: { hits: t.number() }, events: { poke: {} } },
    init: (f) => {
      f.hits = 0;
    },
    events: {
      poke: (f) => {
        f.hits += 1;
      },
    },
    sources,
  });
}

// A local factory whose calls sit in a map handed to the helper.
const ticker = (name: string) => source({
  attach: () => {
    console.log(name);
    return () => {};
  },
});
// One def, held in a const and used by two modules.
const poke = source({
  attach: (publish: (e: string) => void) => {
    publish("poke");
    return () => {};
  },
});

export const system = createSystem({
  modules: {
    a: withSources({ t1: ticker("t1"), t2: ticker("t2"), p: poke }, "a"),
    b: withSources({ p: poke }, "b"),
  },
});
