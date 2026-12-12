/**
 * Rules for changing the oracle itself.
 *
 * 1. The correctness baseline only tightens. `oracle-baseline.json` records
 *    the pinned files, their instruments and allowAbove reasons, and the
 *    layer of every test in a pinned file. Without regenerating the baseline,
 *    pins and instruments may only grow, allowAbove may only shrink, and no
 *    pinned test may move to a higher layer.
 * 2. A pull request that changes any harness file needs the `oracle-change`
 *    label. The harness is the conformance package's own (lib/harness.ts,
 *    including its lock and this baseline), the 2.0 codemod that writes
 *    v2/tests (packages/cli/src/lib/migrate-2/**), plus what decides how it
 *    runs from outside: the workflows, the root package.json,
 *    pnpm-workspace.yaml, .npmrc, and the pnpm-lock.yaml entries that
 *    resolve directive-v1, vitest and ts-morph (lib/lockfile.ts). The codemod
 *    counts as harness for rule 3 too: codemod changes land in their own
 *    labelled PR, never alongside packages/core-next.
 * 3. A pull request that touches packages/core-next may not also touch the
 *    harness: the oracle changes in its own pull request, never alongside the
 *    engine it judges. One exception (Jason, 2026-11-01): signed divergences.
 *    The harness files such a PR changes may be only diff/divergences.json,
 *    with or without harness.lock.json (the lock never changes alone), and
 *    every entry it adds or changes (same id, any field different, compared
 *    with the base) must have a non-empty `approvedBy`, and a changed entry
 *    must be signed afresh (its `approvedBy` or `date` differs from the
 *    base's). Removing an entry is
 *    allowed: it only tightens the oracle (an engine fix that closes a
 *    divergence must drop its entry, or the entry goes stale), and the census
 *    fails the PR if the difference is still there. The census still fails an
 *    entry that covers no real difference,
 *    and rule 2's label still applies. Both ends of divergences.json are read
 *    as data; anything the guard cannot parse fails closed.
 *    A second exception (Jason, 2026-11-17: "Route B: approve the rule
 *    (Recommended)"): an engine PR may remove a name from
 *    contracts/next-unshipped.json once it ships it, again with or without
 *    harness.lock.json. The change must be pure removal: names deleted, none
 *    added, no layer changed, `$comment` unchanged. The guard does not check
 *    that core-next really ships a removed name; the surface gate does (a
 *    missing 1.35 name that is not listed fails at any layer).
 *    A third exception: the named stacked feature steps of the 2.0 beta (RFC
 *    B5). Jason, 2026-12-05: "Stack and merge together (Recommended)". The
 *    option he chose read: "The records PR targets #461's branch and is
 *    reviewed separately with the oracle-change label. It merges into that
 *    branch, then #461 merges to main carrying both, with the label. This is
 *    a named one-off exception to the rule, used once per feature step that
 *    adds names." Jason, 2026-12-06, on how those PRs land past this rule:
 *    "Build the exception (Recommended)" (option text: "Add a fixed list of
 *    the stacked PRs to the guard: number + branch + base main. It's read
 *    only from main, so a PR can't add itself, and it lifts only the
 *    engine-plus-harness rule. The label, ratchet and signed-divergence
 *    checks still apply. A Fable reviewer mutation-tests it before it merges
 *    as its own labelled PR."). The list is contracts/stacked-steps.json,
 *    read from the guard's own checkout (the base), never the head. Rule 3
 *    is lifted only for a PR whose number and head branch match one entry
 *    and whose base is main. Rule 2's label, the ratchet, the signed check
 *    on any divergences.json change and the removal check on any
 *    next-unshipped.json change still apply, and a listed step may not
 *    change stacked-steps.json itself (the list changes in its own PR). A
 *    missing, unreadable or malformed list gives no exception: it fails
 *    closed.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CODEMOD_DIR, LOCK_FILE, isHarnessPath } from "./harness.js";
import { oracleLockHash } from "./lockfile.js";
import { RATCHET_FILE, type Ratchet, checkShrink } from "./ratchet.js";
import { TODO_FILE } from "./v2-tests.js";

export const BASELINE_FILE = "oracle-baseline.json";
export const LABEL = "oracle-change";
const PREFIX = "packages/conformance/";
export const DIVERGENCES_FILE = "diff/divergences.json";
export const UNSHIPPED_FILE = "contracts/next-unshipped.json";
export const STACKED_FILE = "contracts/stacked-steps.json";

/** The pull request being judged, from the event: number and branch names. */
export interface PullRequestRef {
  number: number;
  head: string;
  base: string;
}

/**
 * The PR and the text of stacked-steps.json from the guard's own checkout
 * (null: absent there). Never the head's copy.
 */
export interface StackedInput {
  pr: PullRequestRef;
  steps: string | null;
}

/** stacked-steps.json as the guard's checkout (the base) has it, or null. */
export function readStackedSteps(conformanceRoot: string): string | null {
  try {
    return readFileSync(join(conformanceRoot, STACKED_FILE), "utf8");
  } catch {
    return null;
  }
}

interface Rules {
  rules: Record<
    string,
    {
      rule: string;
      pin?: boolean;
      instruments?: string[];
      allowAbove?: Record<string, string>;
    }
  >;
}
interface Layers {
  files: Record<string, { tests: Record<string, { layer: string }> }>;
}

export interface Baseline {
  pins: string[];
  instruments: Record<string, string[]>;
  allowAbove: Record<string, string[]>;
  layers: Record<string, Record<string, string>>;
  /**
   * The most TODO(directive-2) lines v2/tests may carry (v2/codemodTodo.json
   * `total` when the baseline was written). The census fails a higher total,
   * and a lower one until oracle:update lowers this (tighten-only).
   */
  codemodTodo: number;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function baselineFrom(conformanceRoot: string): Baseline {
  const rules = readJson<Rules>(join(conformanceRoot, "layers.rules.json"));
  const layers = readJson<Layers>(join(conformanceRoot, "layers.json"));
  const pins = Object.entries(rules.rules)
    .filter(([, r]) => r.pin)
    .map(([f]) => f)
    .sort();

  const todoPath = join(conformanceRoot, TODO_FILE);
  const codemodTodo = existsSync(todoPath)
    ? (readJson<{ total: number }>(todoPath).total ?? 0)
    : 0;

  return {
    codemodTodo,
    pins,
    instruments: Object.fromEntries(
      pins.map((f) => [f, [...(rules.rules[f]?.instruments ?? [])].sort()]),
    ),
    allowAbove: Object.fromEntries(
      pins.map((f) => [
        f,
        Object.keys(rules.rules[f]?.allowAbove ?? {}).sort(),
      ]),
    ),
    layers: Object.fromEntries(
      pins.map((f) => [
        f,
        Object.fromEntries(
          Object.entries(layers.files[f]?.tests ?? {}).map(([k, t]) => [
            k,
            t.layer,
          ]),
        ),
      ]),
    ),
  };
}

const index = (layer: string) => Number(layer.slice(1));

/** Ways the current rules are looser than the committed baseline. */
export function checkBaseline(conformanceRoot: string): string[] {
  const path = join(conformanceRoot, BASELINE_FILE);
  if (!existsSync(path)) {
    return [`${BASELINE_FILE} is missing`];
  }
  const base = readJson<Baseline>(path);
  const now = baselineFrom(conformanceRoot);
  const failures: string[] = [];
  for (const file of base.pins) {
    if (!now.pins.includes(file)) {
      failures.push(`${file} was unpinned`);
      continue;
    }
    for (const f of base.instruments[file] ?? []) {
      if (!now.instruments[file]?.includes(f)) {
        failures.push(`${file}: instrument "${f}" was dropped`);
      }
    }
    for (const f of now.allowAbove[file] ?? []) {
      if (!base.allowAbove[file]?.includes(f)) {
        failures.push(`${file}: allowAbove "${f}" was added`);
      }
    }
    for (const [test, layer] of Object.entries(base.layers[file] ?? {})) {
      const current = now.layers[file]?.[test];
      if (current === undefined) {
        failures.push(`${file}: correctness test "${test}" is gone`);
      } else if (index(current) > index(layer)) {
        failures.push(
          `${file}: "${test}" moved up from ${layer} to ${current}`,
        );
      }
    }
  }
  if (failures.length > 0) {
    failures.push(
      `the correctness baseline only tightens; loosening it means regenerating ${BASELINE_FILE} in a PR labelled ${LABEL}`,
    );
  }

  return failures;
}

/** Repo-level files that decide how the suite runs. */
function isOutsideHarness(path: string): boolean {
  return (
    /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) ||
    path === "package.json" ||
    path === "pnpm-workspace.yaml" ||
    path === ".npmrc"
  );
}

function isConformanceHarness(path: string): boolean {
  return (
    (path.startsWith(PREFIX) && isHarnessPath(path.slice(PREFIX.length))) ||
    // The 2.0 codemod writes v2/tests: it is judged as harness (rules 2, 3).
    path.startsWith(`${CODEMOD_DIR}/`)
  );
}

/**
 * Pull-request rules over the changed paths (repo-relative), the labels, and
 * the text at the base and head of pnpm-lock.yaml, v2-passing.json,
 * diff/divergences.json and contracts/next-unshipped.json when the PR changes
 * them (null: absent at that end), and, for rule 3's stacked-step exception,
 * the PR's number and branches with stacked-steps.json from the base.
 */
export function checkPullRequest(
  changedFiles: string[],
  labels: string[],
  lockfile?: { base: string; head: string },
  ratchet?: { base: string | null; head: string },
  divergences?: { base: string | null; head: string | null },
  unshipped?: { base: string | null; head: string | null },
  stacked?: StackedInput,
): string[] {
  const failures: string[] = [];
  // The v2 ratchet only grows: a removal needs a reason and the label.
  if (changedFiles.includes(`${PREFIX}${RATCHET_FILE}`)) {
    if (!ratchet) {
      failures.push(
        `${RATCHET_FILE} changed but its base and head were not provided`,
      );
    } else if (ratchet.base !== null) {
      try {
        failures.push(
          ...checkShrink(
            JSON.parse(ratchet.base) as Ratchet,
            JSON.parse(ratchet.head) as Ratchet,
            labels.includes(LABEL),
            LABEL,
          ),
        );
      } catch {
        failures.push(`${RATCHET_FILE} is not valid JSON at the base or head`);
      }
    }
  }
  const conformance = changedFiles.filter(isConformanceHarness);
  const engine = changedFiles.filter((f) =>
    f.startsWith("packages/core-next/"),
  );
  if (engine.length > 0 && conformance.length > 0) {
    const step = stackedStep(stacked);
    if (step.listed) {
      failures.push(...checkStackedStep(conformance, divergences, unshipped));
    } else {
      const rule3 = checkEngineHarness(conformance, divergences, unshipped);
      failures.push(...rule3);
      if (rule3.length > 0 && step.why) {
        failures.push(step.why);
      }
    }
  }

  const harness = [...conformance, ...changedFiles.filter(isOutsideHarness)];
  if (changedFiles.includes("pnpm-lock.yaml")) {
    if (!lockfile) {
      failures.push(
        "pnpm-lock.yaml changed but its base and head were not provided",
      );
    } else if (
      oracleLockHash(lockfile.base) !== oracleLockHash(lockfile.head)
    ) {
      harness.push("pnpm-lock.yaml (directive-v1 / vitest entries)");
    }
  }
  if (harness.length > 0 && !labels.includes(LABEL)) {
    failures.push(
      `this PR changes the oracle (${harness.join(", ")}) and needs the ${LABEL} label`,
    );
  }

  return failures;
}

/**
 * Rule 3 for a PR that changes packages/core-next and the harness files
 * `conformance` (repo-relative): only signed divergences and pure removals
 * from next-unshipped.json may ride along.
 */
function checkEngineHarness(
  conformance: string[],
  divergences?: { base: string | null; head: string | null },
  unshipped?: { base: string | null; head: string | null },
): string[] {
  const signedFile = `${PREFIX}${DIVERGENCES_FILE}`;
  const unshippedFile = `${PREFIX}${UNSHIPPED_FILE}`;
  const others = conformance.filter(
    (f) =>
      f !== signedFile && f !== unshippedFile && f !== `${PREFIX}${LOCK_FILE}`,
  );
  if (others.length > 0) {
    return [
      `this PR changes packages/core-next and the conformance harness (${others.join(", ")}); land oracle changes in their own PR (only signed ${DIVERGENCES_FILE} entries, or names removed from ${UNSHIPPED_FILE}, with ${LOCK_FILE}, may change alongside the engine)`,
    ];
  }
  const hasSigned = conformance.includes(signedFile);
  const hasUnshipped = conformance.includes(unshippedFile);
  if (!hasSigned && !hasUnshipped) {
    return [
      `this PR changes packages/core-next and ${LOCK_FILE} without ${DIVERGENCES_FILE} or ${UNSHIPPED_FILE}; alongside the engine the lock may change only for a signed divergence or a removed unshipped name`,
    ];
  }

  return [
    ...(hasSigned ? checkSignedDivergences(divergences) : []),
    ...(hasUnshipped ? checkUnshippedRemoval(unshipped) : []),
  ];
}

/** The listed steps, or why the guard cannot trust the text. */
function stackedEntries(
  text: string | null,
): Array<{ pr: number; head: string }> | string {
  if (text === null) {
    return `${STACKED_FILE} is missing from the base`;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return `${STACKED_FILE} is not valid JSON at the base`;
  }
  const steps = (parsed as { steps?: unknown } | null)?.steps;
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    !Array.isArray(steps)
  ) {
    return `${STACKED_FILE} must be an object with a steps array at the base`;
  }
  const out: Array<{ pr: number; head: string }> = [];
  for (const [i, raw] of steps.entries()) {
    const s = (raw ?? {}) as Record<string, unknown>;
    if (
      typeof s.pr !== "number" ||
      !Number.isInteger(s.pr) ||
      s.pr <= 0 ||
      typeof s.head !== "string" ||
      s.head === "" ||
      typeof s.approved !== "string" ||
      s.approved.trim() === ""
    ) {
      return `${STACKED_FILE} step ${i} needs a pr number, a head branch and the owner's approval at the base`;
    }
    if (out.some((o) => o.pr === s.pr)) {
      return `${STACKED_FILE} lists #${s.pr} twice at the base`;
    }
    out.push({ pr: s.pr, head: s.head });
  }

  return out;
}

/**
 * Whether the PR is a listed stacked step: its number and head branch match
 * one entry of stacked-steps.json as the base has it, and its base is main.
 * `why` says why a PR that may have wanted the exception did not get it.
 */
function stackedStep(stacked?: StackedInput): {
  listed: boolean;
  why?: string;
} {
  if (!stacked) {
    return { listed: false };
  }
  const steps = stackedEntries(stacked.steps);
  const none = "so no stacked-step exception applies";
  if (typeof steps === "string") {
    return { listed: false, why: `${steps}; ${none}` };
  }
  const { number, head, base } = stacked.pr;
  const entry = steps.find((s) => s.pr === number);
  if (!entry) {
    return { listed: false };
  }
  if (entry.head !== head) {
    return {
      listed: false,
      why: `${STACKED_FILE} lists #${number} for branch ${entry.head}, but its head is ${head}; ${none}`,
    };
  }
  if (base !== "main") {
    return {
      listed: false,
      why: `#${number} is a listed stacked step but targets ${base}, not main; ${none}`,
    };
  }

  return { listed: true };
}

/**
 * A listed stacked step (Jason, 2026-12-06): rule 3's path rule is lifted,
 * but a changed divergences.json is still checked for signatures, a changed
 * next-unshipped.json for pure removal, and the list itself may not change.
 */
function checkStackedStep(
  conformance: string[],
  divergences?: { base: string | null; head: string | null },
  unshipped?: { base: string | null; head: string | null },
): string[] {
  return [
    ...(conformance.includes(`${PREFIX}${STACKED_FILE}`)
      ? [
          `a stacked step may not change ${STACKED_FILE}; the list changes only in its own PR into main`,
        ]
      : []),
    ...(conformance.includes(`${PREFIX}${DIVERGENCES_FILE}`)
      ? checkSignedDivergences(divergences)
      : []),
    ...(conformance.includes(`${PREFIX}${UNSHIPPED_FILE}`)
      ? checkUnshippedRemoval(unshipped)
      : []),
  ];
}

/** A JSON object's entries, or why the guard cannot trust the text. */
function unshippedEntries(
  text: string,
  end: string,
): Map<string, unknown> | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return `${UNSHIPPED_FILE} is not valid JSON at the ${end}`;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return `${UNSHIPPED_FILE} must be an object at the ${end}`;
  }

  return new Map(Object.entries(parsed as Record<string, unknown>));
}

/**
 * Alongside packages/core-next, next-unshipped.json may only lose names
 * (Jason, 2026-11-17): none added, no layer changed, `$comment` unchanged.
 * Fails closed on anything it cannot read.
 */
function checkUnshippedRemoval(unshipped?: {
  base: string | null;
  head: string | null;
}): string[] {
  const why = `alongside packages/core-next, ${UNSHIPPED_FILE} may only remove names (none added, no layer changed, $comment unchanged); land any other change in its own PR`;
  if (!unshipped) {
    return [
      `${UNSHIPPED_FILE} changed but its base and head were not provided`,
    ];
  }
  if (unshipped.head === null) {
    return [`${UNSHIPPED_FILE} is deleted at the head; ${why}`];
  }
  if (unshipped.base === null) {
    return [`${UNSHIPPED_FILE} is new at the head; ${why}`];
  }
  const head = unshippedEntries(unshipped.head, "head");
  const base = unshippedEntries(unshipped.base, "base");
  if (typeof head === "string" || typeof base === "string") {
    return [
      `${[head, base].filter((x) => typeof x === "string").join("; ")}; the guard cannot check it is a pure removal`,
    ];
  }
  const failures: string[] = [];
  if (canonical(base.get("$comment")) !== canonical(head.get("$comment"))) {
    failures.push(`${UNSHIPPED_FILE} changes its $comment; ${why}`);
  }
  for (const [key, value] of head) {
    if (key === "$comment") {
      continue;
    }
    if (!base.has(key)) {
      failures.push(`${UNSHIPPED_FILE} adds ${key}; ${why}`);
    } else if (canonical(base.get(key)) !== canonical(value)) {
      failures.push(
        `${UNSHIPPED_FILE} changes the layer of ${key} from ${canonical(base.get(key))} to ${canonical(value)}; ${why}`,
      );
    }
  }

  return failures;
}

type ById = Map<string, Record<string, unknown>>;

/** Entries keyed by id, or why the guard cannot trust the text. */
function divergencesById(text: string, end: string): ById | string {
  let entries: unknown;
  try {
    entries = JSON.parse(text);
  } catch {
    return `${DIVERGENCES_FILE} is not valid JSON at the ${end}`;
  }
  if (!Array.isArray(entries)) {
    return `${DIVERGENCES_FILE} must be an array at the ${end}`;
  }
  const out: ById = new Map();
  for (const [i, raw] of entries.entries()) {
    const id = (raw as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || !id) {
      return `${DIVERGENCES_FILE} entry ${i} has no id at the ${end}`;
    }
    if (out.has(id)) {
      return `${DIVERGENCES_FILE} has duplicate id ${id} at the ${end}`;
    }
    out.set(id, raw as Record<string, unknown>);
  }

  return out;
}

/** Key-order-independent JSON, so a reordered entry is not a changed one. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return `{${Object.keys(record)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(record[k])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

/**
 * Every entry added or changed between the base and head is signed
 * (non-empty approvedBy). A removed entry needs no signature: it only
 * tightens the oracle. Fails closed on anything it cannot read.
 */
function checkSignedDivergences(divergences?: {
  base: string | null;
  head: string | null;
}): string[] {
  const why = `alongside packages/core-next, ${DIVERGENCES_FILE} may only add or change signed entries, or remove entries`;
  if (!divergences) {
    return [
      `${DIVERGENCES_FILE} changed but its base and head were not provided`,
    ];
  }
  if (divergences.head === null) {
    return [`${DIVERGENCES_FILE} is deleted at the head; ${why}`];
  }
  const head = divergencesById(divergences.head, "head");
  const base =
    divergences.base === null
      ? new Map()
      : divergencesById(divergences.base, "base");
  if (typeof head === "string" || typeof base === "string") {
    return [
      `${[head, base].filter((x) => typeof x === "string").join("; ")}; the guard cannot check its signatures`,
    ];
  }
  const failures: string[] = [];
  for (const [id, entry] of head) {
    const before = base.get(id);
    if (before !== undefined && canonical(before) === canonical(entry)) {
      continue;
    }
    const signed =
      typeof entry.approvedBy === "string" && entry.approvedBy.trim() !== "";
    if (!signed) {
      failures.push(
        `${DIVERGENCES_FILE} ${before === undefined ? "adds" : "changes"} ${id} without approvedBy; ${why}`,
      );
    } else if (
      before !== undefined &&
      entry.approvedBy === before.approvedBy &&
      entry.date === before.date
    ) {
      // A changed entry is signed afresh: an edit that keeps the old
      // signature and date (say, dropping `op` to widen it) was never
      // signed off.
      failures.push(
        `${DIVERGENCES_FILE} changes ${id} but keeps its old approvedBy and date; a changed entry needs a fresh sign-off; ${why}`,
      );
    }
  }

  return failures;
}
