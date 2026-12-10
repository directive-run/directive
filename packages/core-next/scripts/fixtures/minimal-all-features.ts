// The "minimal-all-features" size fixture (B4, RFC feature-imports §4.2): the
// minimal-app fixture with every feature import configured, so it proves the
// imports did not make the full app bigger. 2.0 only: 1.35 has no feature
// subpaths. The ten imports are every feature the beta ships (restore stays
// wired in createSystem, F8 dropped): the eight system features on
// createSystem, `source()` on a module source and `batch()` on the resolver.
import { createModule, createSystem, t } from "@directive-run/core";
import { batch } from "@directive-run/core/batch";
import { distributable } from "@directive-run/core/distributable";
import { dynamic } from "@directive-run/core/dynamic";
import { history } from "@directive-run/core/history";
import { inspect } from "@directive-run/core/inspect";
import { meta } from "@directive-run/core/meta";
import { observe } from "@directive-run/core/observe";
import { predicates } from "@directive-run/core/predicates";
import { source } from "@directive-run/core/source";
import { trace } from "@directive-run/core/trace";

const counter = createModule("counter", {
  schema: {
    facts: { count: t.number(), saved: t.number() },
    derivations: { doubled: t.number() },
    events: { increment: {} },
    requirements: { SAVE: { value: t.number() } },
  },
  init: (facts) => {
    facts.count = 0;
    facts.saved = 0;
  },
  derive: {
    doubled: (facts) => facts.count * 2,
  },
  events: {
    increment: (facts) => {
      facts.count += 1;
    },
  },
  constraints: {
    unsaved: {
      when: (facts) => facts.count !== facts.saved,
      require: (facts) => ({ type: "SAVE", value: facts.count }),
    },
  },
  resolvers: {
    save: {
      requirement: "SAVE",
      batch: batch({ windowMs: 10 }),
      resolve: async (req, context) => {
        context.facts.saved = req.value;
      },
    },
  },
  effects: {
    title: {
      deps: ["count"],
      run: (facts) => {
        document.title = String(facts.count);
      },
    },
  },
  sources: {
    clicks: source({
      attach: (publish) => {
        const onClick = () => publish("increment");
        document.addEventListener("click", onClick);

        return () => document.removeEventListener("click", onClick);
      },
    }),
  },
});

const system = createSystem({
  module: counter,
  history: history(),
  trace: trace(),
  inspect: inspect(),
  observe: observe(),
  meta: meta(),
  dynamic: dynamic(),
  distributable: distributable(),
  predicates: predicates(),
});
system.start();
system.subscribe(["doubled"], () => {
  console.log(system.read("doubled"));
});
system.events.increment();
