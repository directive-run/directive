// The "minimal-app" size fixture (B4, release requirement R4): the smallest
// usable app, written once on the 2.0 feature-import API. One module with a
// fact, a derivation, an event, a constraint, a resolver and an effect; a
// system, start, one event, one subscription. It uses no feature, so it
// imports none, and 1.35 accepts the same source unchanged: no break-list row
// applies (F1 to F21 all need a feature this app does not use). That makes
// this one file its own 1.35 twin, and scripts/size.mjs bundles it against
// core-next and against packages/core (1.35) like `minimal`.
import { createModule, createSystem, t } from "@directive-run/core";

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
});

const system = createSystem({ module: counter });
system.start();
system.subscribe(["doubled"], () => {
  console.log(system.read("doubled"));
});
system.events.increment();
