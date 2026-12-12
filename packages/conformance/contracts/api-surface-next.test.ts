/**
 * core-next's built public API, at the layers it has built, is 1.35's: the
 * gate in contracts/lib/next-surface.ts, and proof that each rule bites.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRepoRoot, nextPackageDir } from "../lib/core-entries.js";
import { harnessFiles } from "../lib/harness.js";
import { LAYERS, type Layer, layerIndex } from "../lib/layers.js";
import {
  type Drift,
  type Unshipped,
  checkNextSurface,
  currentLayer,
  describeDrift,
  exportLayers,
  readDrift,
  readUnshipped,
  withoutBundlerRenames,
} from "./lib/next-surface.js";
import { type ApiChange, type Surface, extractSurface } from "./lib/surface.js";

const conformanceRoot = join(defaultRepoRoot, "packages/conformance");
const here = join(conformanceRoot, "contracts");
const frozen: Surface = JSON.parse(
  readFileSync(join(here, "api-surface.json"), "utf8"),
);
const changes: ApiChange[] = JSON.parse(
  readFileSync(join(here, "api-changes.json"), "utf8"),
).changes;
const next = extractSurface(nextPackageDir());
const current = currentLayer(conformanceRoot);
const layers = exportLayers(defaultRepoRoot, frozen, Object.keys(frozen));
const unshipped = readUnshipped(conformanceRoot);
const drift = readDrift(conformanceRoot);
const copy = (s: Surface): Surface => JSON.parse(JSON.stringify(s));
const gate = (
  s: Surface,
  options: {
    current?: typeof current;
    changes?: ApiChange[];
    unshipped?: Unshipped;
    drift?: Drift;
    frozen?: Surface;
    layers?: typeof layers;
  } = {},
) =>
  checkNextSurface(
    options.frozen ?? frozen,
    s,
    options.changes ?? changes,
    options.current === undefined ? current : options.current,
    options.layers ?? layers,
    options.unshipped ?? unshipped,
    options.drift ?? drift,
  );
const baseline = gate(next);
const layerOf = (key: string, from: typeof layers = layers) =>
  from.get(key)?.layer as Layer;
/** The failure for a name core-next ships at an unbuilt layer, dropped. */
const dropped = (
  key: string,
  from: typeof layers = layers,
  at: Layer = current as Layer,
) =>
  `core-next ${key} (missing): 1.35 exports it and contracts/next-unshipped.json does not list it (layer ${layerOf(key, from)}, unbuilt at current ${at}): a name core-next ships may not be dropped`;
/**
 * The newest layer but one. From the L13 gate `current` is the newest layer,
 * so no layer is unbuilt above it: the cases about an unbuilt layer run in an
 * in-memory world whose `current` is this fixed lower layer (and the
 * misplaced case one lower still), where the newest layer is still unbuilt.
 */
const BELOW_NEWEST = LAYERS[LAYERS.length - 2] as Layer;
/**
 * The stock "unshipped" name: the first name (sorted) next-unshipped.json
 * lists above `current`, with its entry and layer read from the list, so the
 * self-tests that need one move on as engine slices ship names. When nothing
 * is listed above `current` (every name shipped) the stock is made up: a name
 * 1.35 never had, injected into the frozen surface, the layer table and the
 * list the cases check, at the newest layer, and the stock's world runs at a
 * fixed lower `current` (`BELOW_NEWEST`), since at the real `current` (the
 * newest layer, from the L13 gate) the made-up name would have no unbuilt
 * layer above it. The rule is exercised either way and no case skips.
 */
const realStockKey = Object.keys(unshipped)
  .filter(
    (k) => layerIndex(unshipped[k] as Layer) > layerIndex(current as Layer),
  )
  .sort()[0];
const stock = (() => {
  const synthetic = realStockKey === undefined;
  const key = realStockKey ?? "./internals madeUpStockName";
  const [entry = "", name = ""] = key.split(" ");
  const layer = (unshipped[key] ?? LAYERS[LAYERS.length - 1]) as Layer;
  const world = {
    frozen: frozen as Surface,
    layers,
    unshipped: unshipped as Unshipped,
    /** The `current` the stock's cases are judged at. */
    current: (synthetic ? BELOW_NEWEST : current) as Layer,
  };
  if (synthetic) {
    const f = copy(frozen);
    f[entry] = { ...f[entry], [name]: "function madeUpStockName(): void" };
    const l = new Map(layers);
    l.set(key, { layer, module: "made-up" } as never);
    world.frozen = f;
    world.layers = l;
    world.unshipped = { ...unshipped, [key]: layer };
  }
  /** A layer above `current` that is not the stock's, for the misplaced case. */
  const wrong = LAYERS.find(
    (l) => l !== layer && layerIndex(l) > layerIndex(world.current),
  );
  const baseline = gate(next, world);

  return { key, entry, name, layer, wrong, world, baseline };
})();
const stockKey = stock.key;
const signedRemoval: ApiChange = {
  entry: ".",
  name: "createSystem",
  change: "removed",
  engine: "next",
  reason: "test",
  approvedBy: "jason",
  date: "2026-11-03",
};

describe("core-next public API surface", () => {
  it("core-next's built API is 1.35's at every built layer, except signed changes", () => {
    console.info(
      `[contracts] core-next (current ${current}): entries not shipped yet: ${baseline.unshipped.join(", ") || "none"}; 1.35 names missing at unbuilt layers: ${baseline.unbuilt.length}`,
    );
    for (const d of baseline.drift) {
      console.info(
        `[contracts] core-next signature drift (listed in next-drift.json): ${describeDrift(d)}`,
      );
    }
    expect(baseline.failures).toEqual([]);
  });

  it("a built-layer export removed from core-next fails (a type and a value)", () => {
    const tampered = copy(next);
    for (const name of ["ObservationEvent", "createModule"]) {
      const placed = layers.get(`. ${name}`)?.layer;
      expect(placed).toBeDefined();
      expect(layerIndex(placed as Layer)).toBeLessThanOrEqual(
        layerIndex(current as Layer),
      );
      delete tampered["."]?.[name];
    }
    const failures = gate(tampered).failures;
    expect(failures).toContain(
      `core-next . ObservationEvent (missing): 1.35 exports it and its layer ${layers.get(". ObservationEvent")?.layer} is built (current ${current})`,
    );
    expect(failures).toContain(
      `core-next . createModule (missing): 1.35 exports it and its layer L0 is built (current ${current})`,
    );
    expect(failures.length).toBe(baseline.failures.length + 2);
  });

  it(`a missing unbuilt-layer export is accepted, and fails once its layer is built (stock ${stockKey})`, () => {
    const { key, entry, name, layer, world } = stock;
    expect(layerIndex(layer)).toBeGreaterThan(layerIndex(world.current));
    expect(next[entry]?.[name]).toBeUndefined();
    expect(world.frozen[entry]?.[name]).toBeDefined();
    expect(world.layers.get(key)?.layer).toBe(layer);
    expect(stock.baseline.unbuilt).toContainEqual({ entry, name, layer });
    expect(stock.baseline.failures.some((f) => f.includes(` ${key} `))).toBe(
      false,
    );
    expect(gate(next, { ...world, current: layer }).failures).toContain(
      `core-next ${key} (missing): contracts/next-unshipped.json lists it at ${layer}, but layer ${layer} is built (current ${layer})`,
    );
  });

  // The guard lets an engine PR remove names from next-unshipped.json
  // (Jason, 2026-11-17); this gate is what catches a false removal.
  it(`a name removed from next-unshipped.json that core-next does not ship fails (stock ${stockKey})`, () => {
    const { key, entry, name, world } = stock;
    expect(next[entry]?.[name]).toBeUndefined();
    const { [key]: _, ...removed } = world.unshipped;
    expect(gate(next, { ...world, unshipped: removed }).failures).toEqual([
      dropped(key, world.layers, world.current),
    ]);
  });

  it("a missing export the layer tables do not place fails", () => {
    const tampered = copy(next);
    delete tampered["."]?.createSystem;
    const unplaced = new Map(layers);
    unplaced.set(". createSystem", {
      module: "core/system.ts",
      layer: undefined,
    });
    expect(
      checkNextSurface(
        frozen,
        tampered,
        changes,
        current,
        unplaced,
        unshipped,
        drift,
      ).failures,
    ).toContain(
      "core-next . createSystem (missing): no layer for it (declared in core/system.ts); add it to NAME_LAYERS or MODULE_LAYERS in lib/layers.ts",
    );
  });

  it("a signed removal covers a missing built-layer export", () => {
    // createModule, not createSystem: createSystem's declaration drifts
    // (next-drift.json), and a drift entry for a missing name fails.
    const tampered = copy(next);
    delete tampered["."]?.createModule;
    const removal = { ...signedRemoval, name: "createModule" } as ApiChange;
    expect(gate(tampered, { changes: [removal, ...changes] }).failures).toEqual(
      baseline.failures,
    );
    expect(
      gate(tampered, {
        changes: [{ ...removal, approvedBy: "" }, ...changes],
      }).failures.length,
    ).toBe(baseline.failures.length + 1);
  });

  it("the owner's 13 signed /internals removals each cover one missing built-layer name", () => {
    const removals = changes.filter(
      (c): c is Extract<ApiChange, { change: string }> =>
        "change" in c && c.change === "removed",
    );
    expect(removals.map((c) => c.name).sort()).toEqual(
      [
        "createConstraintsManager",
        "createDerivationsManager",
        "createEngine",
        "createErrorBoundaryManager",
        "createPluginManager",
        "createResolversManager",
        "createRetryLaterManager",
        "createSourcesManager",
        "getCurrentDeps",
        "isTracking",
        "trackAccess",
        "withTracking",
        "withoutTracking",
      ].sort(),
    );
    for (const c of removals) {
      expect(c.entry).toBe("./internals");
      expect(c.engine).toBe("next");
      expect(next["./internals"]?.[c.name]).toBeUndefined();
      expect(frozen["./internals"]?.[c.name]).toBeDefined();
      const message = `core-next ./internals ${c.name} (missing): 1.35 exports it and its layer ${layers.get(`./internals ${c.name}`)?.layer} is built (current ${current})`;
      // Unsigned, or not listed at all, the name fails; signed, it passes.
      for (const without of [
        changes.map((x) => (x === c ? { ...c, approvedBy: "" } : x)),
        changes.filter((x) => x !== c),
      ]) {
        expect(gate(next, { changes: without }).failures).toEqual([message]);
      }
    }
    expect(baseline.failures).toEqual([]);
  });

  it("next-unshipped.json is exactly the names core-next lacks, and is in the harness lock", () => {
    expect(baseline.unshipped).toEqual([]);
    const listed = Object.keys(unshipped).sort();
    expect(baseline.unbuilt.map((u) => `${u.entry} ${u.name}`).sort()).toEqual(
      listed,
    );
    const perLayer: Record<string, number> = {};
    for (const layer of Object.values(unshipped)) {
      perLayer[layer] = (perLayer[layer] ?? 0) + 1;
    }
    // Tighten-only: an engine PR removes a name when it ships it (owner,
    // 2026-11-17: "Route B: approve the rule (Recommended)"), so each
    // layer's count may fall, never rise past the list as it stood then.
    const ceiling: Record<string, number> = { L8: 2, L11: 33, L12: 11, L13: 1 };
    for (const [layer, count] of Object.entries(perLayer)) {
      expect(count, layer).toBeLessThanOrEqual(ceiling[layer] ?? 0);
    }
    expect(harnessFiles(conformanceRoot)).toContain(
      "contracts/next-unshipped.json",
    );
  });

  // Self-tests 1 and 2: before next-unshipped.json, the layer rule accepted
  // any missing name above `current`, so these drops passed silently.
  it("a name core-next ships at an unbuilt layer may not be dropped (/testing, stub entries)", () => {
    // From the L13 gate no layer is above `current`, so the case is judged
    // at the fixed lower `current` (`BELOW_NEWEST`), where the L13 entries'
    // names are still at an unbuilt layer.
    const at = BELOW_NEWEST;
    const before = gate(next, { current: at });
    expect(before.failures).toEqual([]);
    /** A name `entry` ships, 1.35 has, at a layer above `at`. */
    const shippedUnbuilt = (entry: string) =>
      `${entry} ${Object.keys(next[entry] ?? {}).find(
        (n) =>
          !n.startsWith("#ref:") &&
          n in (frozen[entry] ?? {}) &&
          layerIndex(layerOf(`${entry} ${n}`)) > layerIndex(at),
      )}`;
    for (const key of [
      "./testing CoverageReport",
      shippedUnbuilt("./worker"),
    ]) {
      const [entry = "", name = ""] = key.split(" ");
      expect(next[entry]?.[name]).toBeDefined();
      expect(layerIndex(layerOf(key))).toBeGreaterThan(layerIndex(at));
      const tampered = copy(next);
      delete tampered[entry]?.[name];
      const result = gate(tampered, { current: at });
      expect(result.failures).toEqual([dropped(key, layers, at)]);
      expect(result.unbuilt).toEqual(before.unbuilt);
    }
    // An entry core-next stops shipping is a drop of each of its names. The
    // records that name one of its core-next names (the engine "next"
    // addition ./worker WorkerFeatures and next-drift.json's ./worker
    // handleWorkerMessages, B6-7/B6-8) then name a missing export, so each
    // fails too: the drops are counted exactly, the records by name.
    const noWorker = copy(next);
    delete noWorker["./worker"];
    const workerNames = Object.keys(frozen["./worker"] ?? {}).filter(
      (n) => !n.startsWith("#ref:"),
    );
    const noWorkerFailures = gate(noWorker, { current: at }).failures;
    const isDrop = (f: string) =>
      f.startsWith("core-next ./worker ") && f.includes(" (missing): ");
    expect(noWorkerFailures.filter(isDrop).sort()).toEqual(
      workerNames.map((n) => dropped(`./worker ${n}`, layers, at)).sort(),
    );
    expect(noWorkerFailures.filter((f) => !isDrop(f))).toEqual([
      'api-changes.json: ./worker WorkerFeatures (added, engine "next") is stale: core-next does not export ./worker WorkerFeatures',
      "contracts/next-drift.json: ./worker handleWorkerMessages is not a name both 1.35 and core-next export",
    ]);
  });

  // Self-tests 1 and 2 at the root and /plugins. From L12 neither ships a
  // name above `current` (the plugins are L12), so each is judged one layer
  // below the newest layer its entry ships (gate run 3: a skip here fails
  // the census): dropping a name at that layer must fail as unbuilt there.
  // Once the entry ships a name above `current`, that name is used instead.
  const dropsUnbuilt = (entry: string) => {
    const shipped = Object.keys(next[entry] ?? {}).filter(
      (n) => !n.startsWith("#ref:") && n in (frozen[entry] ?? {}),
    );
    const above = shipped.find(
      (n) =>
        layerIndex(layerOf(`${entry} ${n}`)) > layerIndex(current as Layer),
    );
    const name =
      above ??
      [...shipped].sort(
        (x, y) =>
          layerIndex(layerOf(`${entry} ${y}`)) -
          layerIndex(layerOf(`${entry} ${x}`)),
      )[0];
    expect(name).toBeDefined();
    const key = `${entry} ${name}`;
    const layer = layerOf(key);
    const at = (
      above === undefined ? LAYERS[layerIndex(layer) - 1] : current
    ) as Layer;
    expect(layerIndex(layer)).toBeGreaterThan(layerIndex(at));
    const tampered = copy(next);
    delete tampered[entry]?.[name as string];
    expect(gate(tampered, { current: at }).failures).toEqual([
      `core-next ${key} (missing): 1.35 exports it and contracts/next-unshipped.json does not list it (layer ${layer}, unbuilt at current ${at}): a name core-next ships may not be dropped`,
    ]);
  };
  it("a name core-next ships at an unbuilt layer may not be dropped (root)", () =>
    dropsUnbuilt("."));
  it("a name core-next ships at an unbuilt layer may not be dropped (/plugins)", () =>
    dropsUnbuilt("./plugins"));

  // Self-test 3, and the list's other rules.
  it("a stale, built-layer, misplaced or unknown next-unshipped.json entry fails", () => {
    expect(
      gate(next, {
        unshipped: { ...unshipped, "./plugins loggingPlugin": "L11" },
      }).failures,
    ).toEqual([
      "contracts/next-unshipped.json: ./plugins loggingPlugin is stale: core-next ships it (remove it from next-unshipped.json)",
    ]);
    const tampered = copy(next);
    delete tampered["."]?.createModule;
    expect(
      gate(tampered, { unshipped: { ...unshipped, ". createModule": "L0" } })
        .failures,
    ).toEqual([
      `core-next . createModule (missing): contracts/next-unshipped.json lists it at L0, but layer L0 is built (current ${current})`,
    ]);
    expect(
      gate(next, { unshipped: { ...unshipped, ". noSuchName": "L11" } })
        .failures,
    ).toEqual([
      "contracts/next-unshipped.json: . noSuchName is not a 1.35 name",
    ]);
  });

  it(`a next-unshipped.json entry listed at the wrong unbuilt layer fails (stock ${stockKey})`, () => {
    const { key, layer, world } = stock;
    // The stock's layer (L13) is the only one above the stock world's
    // `current`, so the case is judged one layer lower still, where the
    // layer below the stock's is unbuilt and so a wrong unbuilt layer to
    // list it at.
    const at =
      stock.wrong === undefined
        ? (LAYERS[layerIndex(world.current) - 1] as Layer)
        : world.current;
    const wrong =
      stock.wrong ??
      LAYERS.find((l) => l !== layer && layerIndex(l) > layerIndex(at));
    expect(wrong).toBeDefined();
    expect(
      gate(next, {
        ...world,
        current: at,
        unshipped: { ...world.unshipped, [key]: wrong as Layer },
      }).failures,
    ).toEqual([
      `contracts/next-unshipped.json: ${key} is listed at ${wrong}, but lib/layers.ts places it at ${layer}`,
    ]);
  });

  // Self-test 5.
  it('a signed engine "next" removal of a name core-next exports fails as stale', () => {
    expect(next["."]?.createSystem).toBeDefined();
    expect(
      gate(next, { changes: [signedRemoval, ...changes] }).failures,
    ).toEqual([
      'api-changes.json: . createSystem (removed, engine "next") is stale: core-next exports . createSystem',
    ]);
    expect(
      gate(next, {
        changes: [{ ...signedRemoval, change: "changed" }, ...changes],
      }).failures,
    ).toEqual([
      'api-changes.json: . createSystem (changed, engine "next"): only a removal or an addition may carry engine "next"',
      'api-changes.json: . createSystem (changed, engine "next") is stale: core-next exports . createSystem',
    ]);
  });

  it("an added public name fails unless a signed addition covers it", () => {
    expect(next["./plugins"]?.ClobberSummaryEvent).toBeDefined();
    expect(
      baseline.failures.some((f) => f.includes("ClobberSummaryEvent")),
    ).toBe(false);
    const added = copy(next);
    (added["."] as Record<string, string>).BrandNewThing = "TypeAlias x";
    const message =
      "core-next . BrandNewThing (added): 1.35 does not export it and no signed contracts/api-changes.json addition covers it";
    expect(gate(added).failures).toContain(message);
    const listed: ApiChange = {
      kind: "add",
      export: ". BrandNewThing",
      reason: "test",
      approvedBy: null,
      status: "pending-gate",
    };
    expect(gate(added, { changes: [...changes, listed] }).failures).toContain(
      message,
    );
    expect(
      gate(added, {
        changes: [
          ...changes,
          { ...listed, approvedBy: "jason", status: undefined },
        ],
      }).failures,
    ).toEqual(baseline.failures);
  });

  // Before engine "next" on an addition, the workspace check reported a
  // core-next-only addition as stale, so none could be listed.
  it('a signed engine "next" addition covers one core-next-only name; a stale, 1.35, unsigned or pending one does not', () => {
    const nextAdds = changes.filter(
      (c): c is Extract<ApiChange, { kind: "add" }> =>
        "kind" in c && c.kind === "add" && c.engine === "next",
    );
    expect(nextAdds.map((c) => c.export).sort()).toEqual([
      ". BatchOff",
      ". BatchOption",
      ". DynamicMember",
      ". DynamicSlot",
      ". FEATURE",
      ". Feature",
      ". FeatureMembers",
      ". FeatureName",
      ". Missing",
      ". MissingMethod",
      ". NotConfigured",
      ". SourcesOption",
      ". hasFeature",
      "./batch BatchFeature",
      "./batch BatchOff",
      "./batch BatchOption",
      "./batch batch",
      "./distributable distributable",
      "./dynamic DynamicFeature",
      "./dynamic dynamic",
      "./history HistoryFeature",
      "./history history",
      "./inspect inspect",
      "./meta meta",
      "./observe observe",
      "./predicates PredicatesFeature",
      "./predicates predicates",
      "./source SourceFeature",
      "./source SourcesOption",
      "./source source",
      "./trace TraceFeature",
      "./trace trace",
      "./worker WorkerFeatures",
    ]);
    const addedMessage = (key: string) =>
      `core-next ${key} (added): 1.35 does not export it and no signed contracts/api-changes.json addition covers it`;
    // Pass: each covers its own name and no other.
    for (const c of nextAdds) {
      expect(
        gate(next, { changes: changes.filter((x) => x !== c) }).failures,
        c.export,
      ).toEqual([addedMessage(c.export)]);
    }
    const hasFeature = nextAdds.find(
      (c) => c.export === ". hasFeature",
    ) as Extract<ApiChange, { kind: "add" }>;
    const without = changes.filter((x) => x !== hasFeature);
    const label = 'api-changes.json: . hasFeature (added, engine "next")';
    // Stale: core-next lacks the name.
    const lacking = copy(next);
    delete lacking["."]?.hasFeature;
    expect(gate(lacking).failures).toEqual([
      `${label} is stale: core-next does not export . hasFeature`,
    ]);
    // A 1.35 name is not core-next-only.
    expect(
      gate(next, {
        changes: [
          ...changes,
          { ...hasFeature, export: ". createSystem" } as ApiChange,
        ],
      }).failures,
    ).toEqual([
      'api-changes.json: . createSystem (added, engine "next"): 1.35 exports . createSystem, so it is not a core-next-only name',
    ]);
    // Unsigned, or pending-gate: does not count, and unsigned fails.
    expect(
      gate(next, {
        changes: [...without, { ...hasFeature, approvedBy: "" }],
      }).failures,
    ).toEqual([
      `${label} has no approvedBy and is not pending-gate`,
      addedMessage(". hasFeature"),
    ]);
    expect(
      gate(next, {
        changes: [
          ...without,
          { ...hasFeature, approvedBy: null, status: "pending-gate" },
        ],
      }).failures,
    ).toEqual([addedMessage(". hasFeature")]);
    // No reason or date.
    expect(
      gate(next, {
        changes: [...without, { ...hasFeature, reason: " ", date: "" }],
      }).failures,
    ).toEqual([`${label} has no reason`, `${label} has no date`]);
  });

  it("next-drift.json is exactly the names whose signatures drift, each with a reason, and is in the harness lock", () => {
    expect(Object.keys(drift).sort()).toEqual(
      baseline.drift.map((d) => `${d.entry} ${d.name}`).sort(),
    );
    for (const [key, reason] of Object.entries(drift)) {
      expect(reason.trim(), key).not.toBe("");
    }
    expect(harnessFiles(conformanceRoot)).toContain(
      "contracts/next-drift.json",
    );
  });

  // Self-test (b): before next-drift.json, drift was reported and never failed.
  it("a signature drift next-drift.json does not list fails; bundler $N renames are not drift", () => {
    expect(withoutBundlerRenames("f<S extends Schema$1>(): Facts$12<S>")).toBe(
      "f<S extends Schema>(): Facts<S>",
    );
    const v1 = (frozen["."] as Record<string, string>).createModule as string;
    const tampered = copy(next);
    (tampered["."] as Record<string, string>).createModule += "\n// drift";
    const result = gate(tampered);
    expect(result.failures).toEqual([
      `core-next . createModule (drift): its declaration differs from 1.35's and contracts/next-drift.json does not list it: ${describeDrift(
        {
          entry: ".",
          name: "createModule",
          v1,
          next: (tampered["."] as Record<string, string>)
            .createModule as string,
        },
      )}`,
    ]);
    expect(result.drift.map((d) => `${d.entry} ${d.name}`)).toContain(
      ". createModule",
    );
    expect(baseline.drift.map((d) => `${d.entry} ${d.name}`)).not.toContain(
      ". createModule",
    );
    // Listed, the same drift passes.
    expect(
      gate(tampered, { drift: { ...drift, ". createModule": "test" } })
        .failures,
    ).toEqual([]);
    // A bundler rename of a type name is not drift.
    const renamed = copy(next);
    const decl = (renamed["."] as Record<string, string>)
      .createModule as string;
    expect(decl).toMatch(/\b(ModuleSchema|ModulesMap)\b/);
    (renamed["."] as Record<string, string>).createModule = decl.replace(
      /\b(ModuleSchema|ModulesMap)\b/g,
      "$1$$9",
    );
    expect((renamed["."] as Record<string, string>).createModule).not.toBe(
      decl,
    );
    expect(gate(renamed)).toEqual(baseline);
  });

  // Self-test (c).
  it("a next-drift.json entry that no longer drifts, is not a shared name or has no reason fails", () => {
    const fixed = copy(next);
    (fixed["./internals"] as Record<string, string>).createFacts = (
      frozen["./internals"] as Record<string, string>
    ).createFacts as string;
    const stale = (key: string) =>
      `contracts/next-drift.json: ${key} is stale: core-next's declaration matches 1.35's (remove it from next-drift.json)`;
    const fixedResult = gate(fixed);
    expect(fixedResult.failures).toEqual([stale("./internals createFacts")]);
    expect(fixedResult.drift.map((d) => `${d.entry} ${d.name}`)).not.toContain(
      "./internals createFacts",
    );
    // A listed name that never drifted is stale too.
    expect(
      gate(next, { drift: { ...drift, ". createModule": "test" } }).failures,
    ).toEqual([stale(". createModule")]);
    expect(
      gate(next, { drift: { ...drift, ". noSuchName": "test" } }).failures,
    ).toEqual([
      "contracts/next-drift.json: . noSuchName is not a name both 1.35 and core-next export",
    ]);
    expect(
      gate(next, { drift: { ...drift, ". RequirementSet": " " } }).failures,
    ).toEqual(["contracts/next-drift.json: . RequirementSet has no reason"]);
  });

  // Self-test (a): `current: null` used to mean "nothing built", so every
  // name core-next lacks passed as unbuilt and the gate checked nothing.
  it('a "current" that is not a layer fails, naming the field, and nothing else is checked', () => {
    expect(baseline.failures).toEqual([]);
    for (const bad of [null, undefined, "L99", "", 6]) {
      const result = checkNextSurface(
        frozen,
        next,
        changes,
        bad as Layer | null,
        layers,
        unshipped,
        drift,
      );
      expect(result.failures, String(bad)).toEqual([
        `layers.rules.json: "current" is ${JSON.stringify(bad ?? null)}, not a layer (L0 to L13): set it to the highest layer core-next has built, since without one the gate cannot tell built names from unbuilt ones`,
      ]);
    }
    expect(gate(next, { current: null }).failures).toHaveLength(1);
    expect(gate(next, { current: "L0" }).failures).toEqual([]);
  });

  it("every 1.35 export is placed in a layer, the distributable-snapshot types at L12", () => {
    expect([...layers].filter(([, v]) => !v.layer).map(([key]) => key)).toEqual(
      [],
    );
    for (const name of [
      "isSignedSnapshot",
      "DistributableSnapshotLike",
      "SignedSnapshot",
      "SnapshotDiff",
      "SnapshotDiffEntry",
    ]) {
      expect(layers.get(`. ${name}`)?.layer, name).toBe("L12");
    }
  });
});
