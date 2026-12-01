# Phase 3 gate decisions: the L13 gate

Date: 2026-11-27 (run 1), 2026-11-28 to 29 (run 2) 2026-11-29 (run 3) and 2026-11-30 (run 4). L13 is the subpaths: `/testing`, `/adapter-utils`,
`/worker`, `/migration` and `/internals`. Jason took the L13 RFC's decisions
(`rfc-l13-subpaths.md`) on "I approve you for to do everything"
(2026-11-15), each as the RFC's "Option taken" says: (bz) is approved; (ca),
(cb) and (cc) are declined; A1 to A4 and B1 to B6 are approved. N1 is not
taken: it is a beta question and stays with the owner. On 2026-11-27 he
answered four questions the L13 build raised. Selector parity: "B: one
shared tracker (Recommended)". The selector bench: "Accept 1.02-1.04
(Recommended)". The app-fixture caps: "Raise by 100 B for parity
(Recommended)". An unknown constraint id in production: "Keep 2.0 silent in
production (Recommended)", which is a new row, (cf). On 2026-11-28, told
that when a batched resolver that returns per-item results fails under the
"throw" error boundary, 1.35 reports the same error to plugins twice
(onError and onErrorRecovery fire two times each) and then rethrows, while
2.0 reports it once and then rethrows, and that both engines match under
"skip" and "retry-later", he answered: "Approve 2.0's: report once
(Recommended)". That is a second new row, (cg). Two earlier rows show
through L13's subpaths and are approved already: row (as) (L7, "Approve
(Recommended)", 2026-11-05) and row z (GATE-2 and GATE-3, approved
2026-11-01: "a pending settle() resolves at stop or destroy, with no
lingering timer and no late rejection"). For deep fuzz runs, A2 is "Gate on
short seeds; deep runs report (Recommended)" (2026-11-09), and seed 17 stays
on the nightly report list (GATE-12). Claude signs entries for approved rows
on his behalf (GATE-2 rule 1), quoting the row's approval. No `approvedBy`
in `api-changes.json` is filled here, and no `1.35-reads` golden entry is
signed.

## What the L13 gate does

`layers.rules.json` `current` is `"L13"`, the newest layer. core-next runs
every test and differential scenario in the suite: nothing is above
`current` any more.

**Run 1** (of at most 3). It moved `current` to L13, ported, and ran
`ratchet --update` (+25, none lost; 3,173) and `oracle:update`. It:

- rewrote the stock surface cases, which fail loudly once no layer is above
  `current` ("The stock cases");
- made the two (bz) pins 1.35-only by #339's mechanism;
- confirmed all 25 of U16's differences are the 13 approved `/internals`
  removals, and signed them one name each ("U16");
- signed the two new shapes of approved rows a diff scenario can show, (as)
  through `/testing` and z through `/worker`, and pinned the new row (cf);
- pinned the 1.35 behaviour the L13 reviews found unpinned ("The pins");
- made a `gate: L13` mutation run able to mutate the five L13 files ("The
  mutation scope");
- ran every check, the 21 PR seeds and the three deep seeds ("Results").

**Run 2** (of at most 3). Run 1 left PR seed 2 failing on a difference no
row covered. The owner decided it on 2026-11-28 (row (cg), above). Run 2:

- signed row (cg)'s four entries in the narrowest form, with one new rule in
  the harness that reads both traces ("Row (cg)");
- re-lettered run 1's new row from (cd) to (cf): GATE-9 had already given
  (cd) to another row ("The letters introduced at L13");
- confirmed PR seed 17's counterexample is the known `pr17l` ("Seed 17");
- read the three deep seeds' reports ("The deep seeds"): three hard failures
  are of neither allowed shape and are **stops**;
- reran all 21 PR seeds, because the new rule is on the path every seed's
  differences take, and every check ("Results").

**Run 3** (of at most 3; the last without going back to the owner). A
triage of run 2's three deep-seed hard failures (`$G/tri3/`, by replay and
a plain script) found two shapes, both approved rows whose signed entries
were too narrow: no 2.0 bug and no harness artifact. Run 3:

- signed row (bx)'s knock-on at a longer distance, two entries ("Run 3:
  row (bx)");
- signed row (be)'s `back` across a closed changeset, one entry ("Run 3:
  row (be)");
- reran the three deep seeds and all 21 PR seeds: the three run-2 hard
  failures are gone, deep seed 2 exits 0, and **deep seeds 1 and 24301
  each end in a new hard failure, which are stops** ("Run 3: the deep
  seeds"). Nothing was signed for them;
- fixed the letters table's (ce) line.

It changes no engine code: only `packages/conformance`, test files under
`packages/core/src/**/__tests__` and `packages/core-next/src/__tests__`, and
`.github/workflows/mutation-nightly.yml`.

## The L13 decisions

| Row | What it decides | Product verdict | Outcome |
| --- | --- | --- | --- |
| (bz) | A test system's `isRunning`, `isInitialized` and `isSettled` read the live system | Better, visible in tests only | Taken, "I approve you for to do everything" (2026-11-15). U1 keeps the shared part; 2.0's side in core-next l13a-testing |
| (ca) | `eventHistory` records `events.*` calls too | Declined | U2 pins 1.35 |
| (cb) | `createFakeTimers` can schedule | Declined | U3 pins 1.35 |
| (cc) | A worker answers a message it cannot handle | Declined | U14 pins 1.35 |
| (cf), new | An unknown constraint id prints nothing in production; 1.35 prints `[Directive] constraints.disable("x") — no such constraint` there too | Better for size, same in development | Taken, "Keep 2.0 silent in production (Recommended)" (2026-11-27). Pins below; no diff entry (the diff runs development builds) |
| (cg), new | A with-results batch that fails under "throw" is reported to plugins once; 1.35 calls `onError` and `onErrorRecovery` twice each for the one failure. Both rethrow; both report once under "skip" and "retry-later" | Better (one failure, one report) | Taken, "Approve 2.0's: report once (Recommended)" (2026-11-28). Four signed fuzz entries, below |
| (as), L7 | `settle()` and `inspect()` count a running batch | Approved at L7 | A new shape through `/testing`, signed |
| z, GATE-2 | A pending `settle()` resolves at stop or destroy | Approved at L3 | A new shape through `/worker`, signed |
| A1 | The seven entries as 1.35 ships them; the all-in ceiling | Same behaviour | Taken; measured below |
| A2 | Deep runs report, short seeds gate | No behaviour change | "Gate on short seeds; deep runs report (Recommended)" (2026-11-09) |
| A3, A4, B1 to B6 | Fuzz brakes, downstream suites, placements, the all-in fixture, the mutation scope, the scenarios, the selector workload, signing | No behaviour change | Taken, "I approve you for to do everything" (2026-11-15) |
| Selector parity | One shared tracker, as 1.35's | Same behaviour | "B: one shared tracker (Recommended)" (2026-11-27); built in #451, pinned below |
| Selector bench | `selector-1000` at up to 1.04 of 1.35's time | Up to 4% slower per call | "Accept 1.02-1.04 (Recommended)" (2026-11-27); measured below |
| App-fixture caps | Each cap raised by 100 B for the parity fixes | Up to 100 B larger | "Raise by 100 B for parity (Recommended)" (2026-11-27); measured below |
| N1 | The namespaced form becomes an import at the beta | Better (size), worse (migration) | **Not taken.** A beta question for the owner |

## The signed entries

| Row | Scenario | Entries |
| --- | --- | --- |
| The 13 `/internals` removals (owner, 2026-11-03, `api-changes.json`) | "every export of the seven entries, by name and kind (U16)" | `l13-u16-internals-<name>-removed-missing`, 13 entries, one name and one record each: createConstraintsManager, createDerivationsManager, createEngine, createErrorBoundaryManager, createPluginManager, createResolversManager, createRetryLaterManager, createSourcesManager, getCurrentDeps, isTracking, trackAccess, withTracking, withoutTracking |
| (as), "Approve (Recommended)" (2026-11-05) | "settleWithFakeTimers while a batched resolver's handler runs (row (as) through /testing)" | `l13-as-testing-settle-with-fake-timers` (step 3, `data[1]`: 1.35 "returned", 2.0 "threw: [Directive] settleWithFakeTimers did not settle after 30ms. 1 resolvers still inflight: load") |
| z, approved 2026-11-01 | "a worker's SETTLE with a resolver in flight, then DESTROY (row z through /worker)" | `l13-z-worker-settle-result-at-destroy-extra` (step 4: 2.0 posts `SETTLE_RESULT` success: true at DESTROY) and `l13-z-worker-settle-result-timeout-missing` (step 6: 1.35 posts success: false, "settle() timed out after 5000ms. 1 unmet requirements: LOAD", after 5 s) |
| (cg), "Approve 2.0's: report once (Recommended)" (2026-11-28) | the fuzz (group `row-cg`; pinned case in `diff/fuzz/pinned.json`) | `l13-cg-hook-onError-second-report-missing`, `l13-cg-hook-onErrorRecovery-second-report-missing` (the report 1.35 makes again) and `l13-cg-hook-onError-second-report-changed`, `l13-cg-hook-onErrorRecovery-second-report-changed` (the pairing form). See "Row (cg)" |

| (bx)'s knock-on, "Yes, widen (bx) to its knock-on effects (Recommended)" (2026-11-22) | the fuzz (group `row-bx`) | `l13-fuzz-bx-hook-onDerivationCompute-moved-before-read` and `l13-fuzz-bx-observe-derivation-compute-moved-before-read`. See "Run 3: row (bx)" |
| (be), "Approve all as recommended (Recommended)" (2026-11-10) | the fuzz (group `row-be`) | `l13-fuzz-be-hook-onFactsBatch-changed-back-across-changeset`. See "Run 3: row (be)" |

23 entries. The first 16 are hand scenarios' entries: each names its records,
with a count. The four (cg) entries and run 3's three are fuzz entries, each bounded by a rule.
(bz) and (cf) have no entry: no diff scenario shows either. (bz)
shows only in two ported tests, and (cf) only in a production build.

**Each is narrow** (`diff/self/l13-gate.test.ts`, 7 tests). The scenario as
written is explained by exactly its entries. A nearby shape, run under the
same name, still fails: `settleWithFakeTimers` with a 20 ms total (another
message); a SETTLE with its own 1 s timeout (another step and message); a
14th `/internals` name missing on 2.0 (`safeStringify`).

**What each row looks like to a user.**

- Row (as) through `/testing`. While a batched resolver's handler runs,
  1.35's `inspect().inflight` is empty and 2.0's lists the batch. The
  helpers read that list, and are the same code on both engines. So
  `settleWithFakeTimers(ts, noop, { totalTime: 30 })` returns at once on
  1.35, before the batch has finished, and throws "did not settle" on 2.0;
  `waitForIdle(30)` resolves on 1.35 and times out on 2.0. With an advance
  function that moves the clock, 2.0 waits for the batch and returns. This
  is the risk the owner approved with the row at L7 ("a fake-timer test
  that awaits settle() during a batch wait waits until the timers advance").
- Row z through `/worker`. With a resolver in flight, SETTLE and then a
  later DESTROY: 2.0 answers `SETTLE_RESULT` success: true at DESTROY; 1.35
  answers success: false 5 s after the SETTLE, from a destroyed system.
- Row (cf). `system.constraints.disable("nope")` in a production build:
  1.35 prints a warning, 2.0 prints nothing. Development prints the same
  warning on both.

## Row (cg)

**What a user sees.** A batched resolver written with
`resolveBatchWithResults` returns `{ success: false, error }` for an item,
and the system's `errorBoundary.onResolverError` is `"throw"`. A plugin's
`onError` and `onErrorRecovery` are each called twice for that one failure on
1.35 and once on 2.0. Both engines then rethrow the error. Under `"skip"` and
`"retry-later"` both report once. Probe: `$G/tri2/repro.mjs` (public API
only; outputs `$G/tri2/repro-*.txt`).

**The entries.** All four have `when` batched, batchWithResults, batchFails
and throw, none ends a case, and each quotes the owner's answer.

| Entry | Covers | Proof that it is narrow |
| --- | --- | --- |
| `…-onError-second-report-missing`, `…-onErrorRecovery-second-report-missing` | A batch item's error report (the bound: a batch resolver's id, a batch attempt's message; for the recovery hook the strategy "throw") that 1.35 made again, in a step and phase where 1.35 made that exact record twice as often as 2.0, and 2.0 at least once | Still fail: the same pair under "skip", under "retry-later", for a single resolver, with another error (another attempt or item), a third report, a report 2.0 lacks outright, a batch not of the with-results form |
| `…-onError-second-report-changed`, `…-onErrorRecovery-second-report-changed` | The pairing form. The comparison pairs a step's reports in order, so when another resolver's error follows on both engines, 1.35's second report pairs with 2.0's report of that next error. Covered only where 1.35's record of the pair is one the missing entry would cover, and 2.0's record equals 1.35's own unpaired record as compared | Still fail: 2.0 reporting an error 1.35 never reported; the same resolver and id with another message; the pairing entries without the missing entries |

`diff/self/l13-gate-run2.test.ts` holds these (18 tests). Two of them fail
under a matching change to the rule (`$G/logs/r2a/self-mut1.log`,
`self-mut2.log`): accepting any unpaired record fails "the pairing form
where 2.0's record is not 1.35's own unpaired record"; accepting any count
above 2.0's fails "a third report".

**The rule** is `reportedTwiceForm` in `diff/scenario.ts`, in the form of
row t's `mispairedForm`: it never excuses by kind and count alone. It adds a
field to `Difference` and reads the two traces; it does not change how the
comparison pairs records (`diff/compare.ts` gains one optional field and
nothing else), and no existing self-test's result changed (the whole diff self-test suite: 588 tests in 35 files exit 0, the 570 earlier ones as before and the 18 new).

**Replays on the final tree** (`$G/r2/replay/`): the shrunk case `s2`, its plain form `s2plain` and `c0late` are 0 unexplained each, with both pairing entries used; `noc0`, `c0ok` and the "skip" and "retry-later" forms are 0 unexplained (the last three with no difference to explain).

**A side finding, unchanged.** Without a second resolver (`noc0`), the
second report is one plain missing record, and
`l7-fuzz-b-hook-onError-missing-batchFails` (and its `onErrorRecovery` twin)
takes it first and ends the case. That entry's reason describes quirk b's
cancel-then-error, not this shape. In the shrunk case itself,
`l2-quirk-b-hook-onError-missing` likewise takes 1.35's own unpaired record
of the single resolver's error and ends the case. Neither signed entry was
widened or edited. Narrowing them is a follow-up; until then the two (cg)
missing entries are reached only through the pairing entries and the
self-tests.

## Run 3: row (bx)

**What a user sees.** A watched distributable snapshot that includes facts
also subscribes to them on 2.0 (row (bx)). On a fact write 2.0 reads the
snapshot again, which computes any stale derivation it holds; 1.35 computes
that derivation at its next read. The value and the dependencies are the
same; only the moment differs. The L12 entries cover that compute exactly
one step earlier, for a seed's derivation or module z's `h0`.

**What the deep seeds showed** (`$G/tri3/specs/deep1-min.json`,
`deep2-min.json`). With a derivation registered after the watch, the
compute is two or three steps earlier (deep seed 1: `h0`, steps 4 and 6).
Deep seed 2 shows the same for a `define` step's `z1`, two steps earlier
and one step earlier; `z0` and `z1` are outside the L12 entries' id class
(`snapshotDerivation`), which is why its one-step move was not covered.
With the watch's facts empty, or with no watch, every one of these cases
passes (`$G/tri3/replay/`, the nofacts and nowatch replays).

**The entries.** Two new entries beside the L12 ones, which are unchanged
(a self-test pins their `by: -1`, date and class). Each has the new field
`beforeRead` and covers a compute record moved one or more steps earlier
only where all of these hold (`diff/scenario.ts` `EarlyComputes`):

1. the case has a fact-including watch (`when` watchIncludesFacts);
2. the two records are equal as compared (`sameAsCompared`): the same
   derivation (`same`), the same value and, on the hook, the same
   dependencies;
3. 1.35 makes no compute of that derivation between the two: its record is
   its next compute, the read that found it stale, so 2.0's compute is
   never later than 1.35's read and never moves past it;
4. no other record of that derivation (compute, invalidation, notify)
   differs between the two steps, apart from the same move in the twin
   stream;
5. the id is in the new class `watchedDerivation`: `snapshotDerivation`,
   or `z0` or `z1`.

`fileMoves` tries the L12 `by` entries first, so a one-step move they
covered before is still theirs. **A departure from the run-3 brief, said
plainly:** the brief described the shape as "more than one position"; deep
seed 2 also needs a one-step move of `z1`, so the new entries take a move
of one step too, in the strict form above, and name a wider id class. No
existing entry's matcher changed.

**Proofs** (`diff/self/l13-gate-run3.test.ts`, 23 tests at run 3; 27 with
the review's four, see "Review"). The same move
still fails without a fact-including watch, with a different value, with
different dependencies (the hook's record), for a different derivation id,
for an id outside the class, moved later, moved past 1.35's read, and with
another difference of that derivation in between. Replays on the final
tree (`$G/r3/in-min/replay/`, `$G/r3/in-full/replay/`): `deep1-min`,
`deep2-min`, the full `deep1` and `deep2`: 0 unexplained each.

## Run 3: row (be)

**What a user sees.** `goBack(2)` from one snapshot past a closed
changeset: 1.35 subtracts 2 and lands inside the changeset; 2.0 takes the
changeset as one step, as 1.35's own doc says, and lands on its start
(`$G/tri3/repro-b.mjs`: 1.35 index 2 with f0 = 1, f1 = 4; 2.0 index 0 with
f0 = 0, f1 = 0). 2.0's side is pinned in core-next
`l8-history-rows-ba-bc-be.test.ts`, "from outside, into a changeset: one
plain step to its end, then across it to its start". The conformance pin
already exists by #339's mechanism: `tests/core/l8-history-pins-oracle`
U8 "(b) goBack from outside a changeset moves one snapshot, onto its end"
keeps the shared part and records 1.35's side (index 3) in its comment. No
new pin was needed.

**The entry.** `l10-fuzz-be-hook-onFactsBatch-changed-back` needs a
differing second key in the restore's batch and is unchanged. The new
entry has the new field `acrossChangeset` and covers a pair of restore
batches in a `back` step only where all of these hold (`diff/scenario.ts`
`markAcrossChangeset`):

1. both engines navigate once in the step, from the same snapshot;
2. a changeset closed before it, the same on both engines by its snapshot
   ids, and the `back` starts at or past its end;
3. 1.35 lands inside the changeset and 2.0 on its start (as run 3 wrote
   it; the review narrowed this to the index the step's `steps` give, see
   "Review");
4. the facts 2.0's restore leaves equal the facts it held when the
   changeset began (read from 2.0's own onFactsBatch, onFactSet and
   onFactDelete records), and the restore writes no other fact.

It ends the comparison there, as the L10 entry does. Only `back` is
signed: row (be) is about `goBack`, and no case shows a `forward`.

**Proofs** (the same self-test file). Still failing: a plain `back` with no
changeset, an opened changeset that never closed, a `back` that does not
cross the boundary (four forms), 2.0 on the start with a wrong fact value,
a fact left as the changeset wrote it, a fact the system did not hold, a
`goTo`, a `forward`, a batch that is not a restore's. Replays:
`deep24301-min`, its two-key variant and the full `deep24301`: 0
unexplained each.

## Run 3: the deep seeds

Report mode, 5,000 runs, 8 GB heap (`$G/r3/deep/`; the first pass of seed
24301 is in `$G/r3/deep-pass1/`).

| Seed | Exit | Seconds | Reported batched cases | Hard failure |
| --- | --- | --- | --- | --- |
| 1 | 1 | 2,374 | 14 | **One, new** (plugins phase): stop 1 below |
| 2 | 0 | 1,927 | 11 | None |
| 24301 | 1 | 1,790 | 4 | **One, new** (plugins phase): stop 2 below |

Run 2's three hard failures no longer fail. Seeds 1 and 24301 now run
past them and reach phases run 1 never reached, where each finds one more.

**The stops. Nothing was signed for either; specs and both traces are in
`$G/r3/stops/`.**

1. **Deep seed 1, plugins phase, 5 differences: a new shape, untriaged**
   (`r3deep1.json`; no watch, no history, no batch). Three constraints on
   one fact; resolver `r2` fails its only attempt. In the `settle` step
   1.35 completes `r0` and `r1` (their writes, `onResolverComplete`,
   `onRequirementMet`). 2.0 starts `r2` again, its write retracts the
   other two requirements, and `r0` and `r1` are canceled. The 5 unexplained
   records are 1.35's `wrote`, complete and met records that 2.0 lacks.
   It matches no row this gate knows.
2. **Deep seed 24301, plugins phase, 26 differences: row (be) in another
   form** (`r3deep24301b.json`). `back 2` from a changeset's own end
   (index 7 of a changeset over 4 to 7): 1.35 lands on the start (index 4)
   and drops the second step; 2.0 lands one snapshot before it (index 3).
   This is the form GATE-7's correction describes and core-next pins
   ("from inside, a step lands on the start and the step left goes on from
   there"), not the form signed above (1.35 inside, 2.0 on the start), so
   the run-3 entry rightly does not take it. Covering it is one more
   signed entry: a fourth run, the owner's call.

Seed 24301's first pass stopped on an earlier case (`r3deep24301.json`:
`back 2` from one past a changeset, 1.35 inside, 2.0 on the start). That
is the signed form; the rule missed it because it read facts from
onFactsBatch only and a plain `set` reports onFactSet. The rule now reads
both (a self-test covers it), the case replays with 0 unexplained, and
the second pass ran past it to stop 2.

**Reported batched cases, one line each** (they do not fail the run):

- 1/1 to 1/5 (cases 857, 1028, 1395, 2195, 2816): GATE-12's, same counts.
- 1/6 (up to L13, case 1317, 96 differences): new, untriaged.
- 1/7 (up to L13, case 1981, 1 difference): new, untriaged.
- 1/8 (data forms, case 102, 1 difference): new, untriaged.
- 1/9 (data forms, case 651, 8 differences): new, untriaged.
- 1/10 (data forms, case 976, 1 difference): new, untriaged.
- 1/11 (data forms, case 1150, 209 differences): new, untriaged.
- 1/12 (data forms, case 1234, 1 difference): new, untriaged.
- 1/13 (data forms, case 1369, the shared wait found no common end time in 12 rounds): new, untriaged.
- 1/14 (plugins, case 133, 118 differences): new, untriaged.
- 2/1 to 2/7: GATE-12's (2/4 is now case 1623).
- 2/8 (plugins, case 631, 26 differences): new in run 1, untriaged.
- 2/9 (plugins, case 1108, 1 difference): new, untriaged.
- 2/10 (plugins, case 1522, 2 differences): new, untriaged.
- 2/11 (createTestSystem, case 787, 2 differences): new, untriaged.
- 24301/1, /3, /4 (cases 422, 2654, 3053) and /5 (now case 1078): GATE-12's.

1/6 to 1/14 and 2/9 to 2/11 are new to this file because run 1's hard
failures ended those seeds before the phases that hold them.

## Run 4: the owner's approval

Run 3 was the last run allowed without the owner. On 2026-11-30 he was
asked: "May I do a fourth run that signs narrow entries for both under
those existing rows and reruns the long seeds?", for run 3's two stops:
deep seed 1 as a knock-on of GATE-1 row a, and deep seed 24301 as a second
form of row (be). He answered: "Yes, run 4, sign both (Recommended)". The
six entries below are signed on that instruction and quote it. Nothing
else was signed.

## Run 4: row a's knock-on

**What a user sees.** Under `onResolverError: "retry"` 1.35 never runs a
failed resolver again; 2.0 re-dispatches it (GATE-1 row a). If that second
run writes a fact and the write withdraws the requirements of other
resolvers still in flight, 2.0 cancels those runs, as either engine does
for any write that withdraws a requirement. On 1.35 the second run never
started, so they finish. A plain script on the public API shows it
(`$G/tri4/repro-deep1.mjs`, outputs beside it): 1.35 runs `r2` once and
completes `r0` and `r1`; 2.0 runs `r2` twice and cancels `r0` and `r1`.
Not a 2.0 bug and not a harness artifact: it follows from row a.

**Why row a's stop did not drop them.** The row a entries end the case at
the re-dispatch, and the stop drops unmatched records after the last
record both engines matched before it. Here the alignment paired 2.0's
extra pass with a later pass of 1.35's, so 1.35's five completion records
of `r0` sit before that shared point and were still compared.

**The entries.** Five, one per record kind, in group `quirk-a`, with the
new field `afterRetryWrite`: `l13-fuzz-a-external-wrote-`,
`-hook-onResolverComplete-`, `-observe-resolver-complete-`,
`-hook-onRequirementMet-` and `-observe-requirement-met-missing-after-retry-write`.
The narrower of the two options was taken: entries, not a change to the
stop rule (`isPastSharedPoint`, `shiftedTwins`), which would have reached
every `ends` row. No existing entry changed. Each covers a record 1.35
made and 2.0 lacks only where all of these hold (`diff/scenario.ts`
`markAfterRetryWrite`):

1. the case's boundary is "retry" (`when` resolverRetry);
2. the record is of run m of a resolver on 1.35 (its `wrote` record says
   so; for the others, the nearest run record of that resolver before it);
3. 2.0 never reports run m's write and, in the same step, cancels that
   resolver with run m the last it started;
4. that cancel is in the pass right after the write of run n of another
   resolver, with no other fact record between;
5. run n is row a's re-dispatch: n is 2 or more, 2.0 started it after the
   failure both engines reported, and 1.35 never starts it.

**Proofs** (`diff/self/l13-gate-run4.test.ts`, 26 tests, 12 for this row).
Still failing: another boundary (no trigger, "retry-later"), the writing
run being the first (no re-dispatch), 1.35 starting that run too, a
resolver that never failed, a run 2.0 did not cancel, a cancel after
another fact record, a cancel in a later pass or a later step, a run 2.0
finished, another run of the resolver, and a record that is not a
completion. Replay of `r3deep1` on the final tree
(`$G/r4/in-stops/replay/`): 0 unexplained, the five entries used.

## Run 4: row (be) from a changeset's own end

**What a user sees.** `goBack(2)` from the end of a closed changeset: 1.35
jumps to the changeset's start and drops the second step; 2.0 takes the
changeset as one step and one more plain step. This is the form GATE-7's
correction describes and core-next pins in
`l8-history-rows-ba-bc-be.test.ts`.

**The entry.** `l13-fuzz-be-hook-onFactsBatch-changed-back-from-changeset-end`,
beside the L10 and run-3 entries, which are unchanged. It has the new
field `fromChangesetEnd` and covers a pair of restore batches in a `back`
step only where all of these hold (`markAcrossChangeset`):

1. both engines navigate once in the step, from the same snapshot, which
   is the end of a changeset that closed before, the same on both by its
   snapshot ids;
2. the step asks for n steps, two or more;
3. 1.35 lands on the changeset's start;
4. 2.0 lands n - 1 snapshots before the start (the first snapshot at
   most);
5. the facts 2.0's restore leaves equal the snapshot 2.0 itself took at
   the index it lands on (its `onSnapshot` record), and the restore writes
   no fact that snapshot lacks.

It ends the comparison there, as the other two do.

**Proofs** (the same file, 12 tests). Still failing: no trigger, no
changeset, a changeset that never closed, a `forward`, a `goTo`, a
`back 1`, 2.0 there with a wrong value, with a fact left unrestored, with
a fact the snapshot lacks, or with no snapshot record of that index, 2.0
on another index with that index's facts, 1.35 inside the changeset or
elsewhere, a `back` from past the end, and a batch that is not a
restore's. The older row (be) entries do not take the control. Replays:
`r3deep24301b` 0 unexplained with this entry; `r3deep24301` still 0 with
the run-3 entry.

**One reported case now passes.** Seed 1's reported case 1/3 (GATE-12's,
case 1395, a batched case) has this form and replays with 0 unexplained,
this entry used (`$G/r4/specs/r3case1395.json`,
`$G/r4/in-new/replay/new-r3case1395.json`).

## Run 4: the deep seeds

Report mode, 5,000 runs, 8 GB heap (`$G/r4/deep/`).

| Seed | Exit | Seconds | Reported batched cases | Hard failure |
| --- | --- | --- | --- | --- |
| 1 | 1 | 2,043 | 13 | **One, new** (plugins phase, test 1,302; run 3 stopped at 349): stop 1 below |
| 24301 | 1 | 1,766 | 5 | **One, new** (plugins phase, test 1,261; run 3 stopped at 203): stop 2 below |

Run 3's two stops no longer fail. Each seed ran about a thousand cases
further into the plugins phase and found one more hard failure, of a shape
not seen before. **Nothing was signed for either; specs and both traces
are in `$G/r4/stops/`.** Both cases have a fact-including watch and a
`replay` step (triggers `watchIncludesFacts`, `replayedOrImported`), and
both use row (bx) entries already; whether they are row (bx) again is not
established.

1. **Deep seed 1, 2 differences** (`r4deep1.json`). In a `batch` step
   that writes two facts, the first `onDerivationInvalidate` is of `d0` on
   1.35 and of `d1` on 2.0, and 2.0 has one more invalidation (`d2`).
   History, trace, "retry-later"; a `module` unregister and two `define`
   steps come before.
2. **Deep seed 24301, 2 differences** (`r4deep24301.json`). After a
   distributable snapshot skips the throwing `d0`, the next `onError` and
   `onErrorRecovery` name `sourceId` "d1" on 1.35 and "d0" on 2.0; 2.0
   reported "d1" just before (the two reports are in the other order, or
   one is paired across).

**Reported batched cases** (they do not fail the run):

- Seed 1, 13 cases: run 3's 14 without 1/3 (case 1395, above). In this
  run's numbering: cases 857, 1028, 2195, 2816; 1317, 1981; 102, 651,
  976, 1150, 1234, 1369; 133. Same phases and difference counts as run 3
  lists for them.
- Seed 24301, 5 cases: 422, 2654, 3053 and 1078 as before, and **one
  new, untriaged**: plugins phase, case 797, 2 differences, the first an
  `onInit` hook extra on 2.0 in step 0 (`$G/r4/deep/r-24301/case-5.json`).
  Run 3's hard failure had ended the seed before it.

## Run 5: the finish

**The owner's decision.** Run 4 ended with two new long-seed hard failures
and nothing signed for them. Both were then triaged (`$G/tri5a/`,
`$G/tri5b/`, each with a plain script on the public API and its outputs on
both engines) as knock-ons of approved row (bx): a watch that includes
facts also hears those facts on 2.0. Neither is a 2.0 bug. On 2026-11-30
the owner was asked how the gate should finish and answered: "Sign both,
merge on short seeds (Recommended)". That option was: sign narrow (bx)
entries for both cases with self-tests, replay the two failing specs to 0
unexplained, rerun the checks and the short seeds, and run no more long
seeds for the gate. Under the 2026-11-09 rule the long seeds run nightly
and report; a real 2.0 bug they find still blocks at once.

Four entries are signed on that instruction and quote it, all in group
`row-bx` with `when` watchIncludesFacts. No existing entry changed and the
comparison (`compareContract`) did not change. Nothing else was signed.

**Long seed 1, test 1,302: a run of invalidations that 2.0 opens with a
derivation stale on 1.35.** `d1` throws once, so on 1.35 it stays stale.
2.0's watch hears the next write of `f1`, reads its snapshot again and so
computes `d1` and `d2` (the `retracked-extra` entries). The next batch
writes `f1` and then `f0`: 2.0 invalidates `d1`, `d2`, then `d0`; 1.35
invalidates `d0` only. The comparison pairs 1.35's `d0` with 2.0's `d1`,
which leaves a `changed` at `args[0]` and an extra `d0`. The probe
(`$G/tri5a/repro-deep1b.mjs`) shows the same on the public API; with the
watch's facts empty the engines agree, and with an explicit read of `d1`
and `d2` before the batch 1.35 gives 2.0's order.

- `l13-fuzz-bx-hook-onDerivationInvalidate-stale-led-changed`: the pair,
  where 2.0's id is a fuzz derivation stale on 1.35 just before 1.35's
  record and 1.35's id is fresh there.
- `l13-fuzz-bx-hook-onDerivationInvalidate-stale-led-extra`: 2.0's own
  invalidation of 1.35's id later in the same run of invalidations, in the
  same step; it also `requires` the pair.

Both read the new mark `staleLed` (`markStaleLed`, diff/scenario.ts), set
on both differences or neither. The pair is also not marked when 2.0 never
invalidates 1.35's derivation in that run, so a 2.0 that dropped a live
invalidation still fails. `markStale`'s timeline moved into a function
both marks read (`staleTimeline`); its rule is unchanged. There is no
observe twin: neither engine observes an invalidation.

**Long seed 24301, test 1,261: the other half of a swap of error
reports.** `d0` throws and `d1` reads `d0`, so every snapshot read reports
one message three times (`d0`, `d0`, `d1`). 2.0's extra read at the end of
the write adds one more group and two "Skipping derivation" warnings
(probe `$G/tri5b/repro-deep24301.mjs`: nine reports on 2.0, six on 1.35,
six on both with the watch's facts empty). The comparison pairs the
reports one place apart: 1.35's `d0` with 2.0's `d1`, which the run-5 L12
entries `repaired-changed` cover, and further on 1.35's `d1` with 2.0's
`d0`, where 2.0 has no unpaired `d1` report left for those entries to
read.

- `l13-fuzz-bx-hook-onError-swapped-changed` and
  `l13-fuzz-bx-hook-onErrorRecovery-swapped-changed`: a `changed` at
  `args[0].$error.sourceId` between two fuzz derivations, in a recoverable
  derivation error with the same message on both sides, only where the
  same step holds the opposite pair of that hook covered by the
  `repaired-changed` entry and an extra warning covered by
  `l12-fuzz-bx-console-warn-distributable-skip-extra` (the new field
  `swapOf`, `swapped` in diff/scenario.ts). A `swapOf` entry never counts
  as the cover of the opposite pair.

**Self-tests** (`diff/self/l13-gate-run5.test.ts`, 14; the seed-24301
tests read the seed's own two traces up to the failing step,
`l13-gate-run5.seed24301.json`, because the pairing depends on the whole
case before it). Each of these still fails: no fact-including watch; a
2.0 id that is not stale on 1.35; an extra invalidation of a different
id; the pair with no later invalidation of 1.35's id; the extra record
without the pair. For the swap: no fact-including watch; no opposite
pair; the opposite pair in another step; an opposite pair no listed entry
covers; no extra-read warning; another error source; a different message.
The census checks both fields' shapes (lib/census.ts).

**Replays.** `r4deep1` and `r4deep24301`: 0 unexplained each (2 each
before). Run 3's `r3deep1`, `r3deep24301`, `r3deep24301b`: still 0
(`$G/r5/replay/`).

**The gate merges on the short seeds.** All 21 PR seeds were rerun on the
final harness (Results). No long seed was rerun, by the owner's decision.
The long seeds run nightly and report. Their reported, untriaged cases at
the time of the merge:

- Seed 1: reported cases 1/6 to 1/14 (in run 4's numbering, cases 1317,
  1981, 102, 651, 976, 1150, 1234, 1369 and 133).
- Seed 2: reported cases 2/8 to 2/11 (2/8 is described under "The deep
  seeds"; the others under "Run 3: the deep seeds").
- Seed 24301: case 797 (an `onInit` hook extra on 2.0 in step 0; "Run 4:
  the deep seeds").

Whether the long seeds now run clean past tests 1,302 and 1,261 is not
known: the two specs replay clean, and the nightly run will say what
comes after them.

## Review

One correctness review of the branch (HEAD bfced42f) found one blocker,
fixed here, and seven follow-ups, logged and not fixed.

**The blocker.** `l13-fuzz-be-hook-onFactsBatch-changed-back-across-changeset`
was wider than row (be). `acrossChangeset` (`diff/scenario.ts`) never read
the step's `steps`: it took any 2.0 that landed on the changeset's start
while 1.35 was inside. The reviewer's probe: a changeset over indexes 1 to
4, `back 3` from index 5, 1.35 on index 2. A wrong 2.0 that stopped on the
start (index 1) and dropped the step left had 0 unexplained; the right 2.0
(index 0, as core-next `l8-history-rows-ba-bc-be.test.ts` pins: "goBack(3)
from outside takes the changeset as one of its steps") had 3.

**The fix.** The rule now computes where 2.0 must land (`landing`): each
step taken in turn, a closed changeset's end to its start as one step,
any other step one index back, index 0 the floor. 2.0 must land on that
index, and it must be the changeset's start or before it. On the start
the fact check is unchanged (the facts 2.0 held when the changeset
began). Before the start, the facts 2.0's restore leaves must equal the
snapshot 2.0 took at that index (its onSnapshot record), with no other
fact written, as the from-the-end form reads it. No entry was signed or
edited: the entry's reason still describes the `back 2` case ("2.0 on its
start"), and its opening words give the rule ("each step is taken in turn
with the steps left counted down").

**Proofs** (`diff/self/l13-gate-run3.test.ts`, four new tests). The probe's
wrong 2.0 now fails, under the entry alone and under every row (be)
entry. The right 2.0 of `back 3` is excused: the same row, more steps.
Still failing there: the right index with a fact that differs from its
snapshot, a snapshot that says otherwise, no snapshot record. With no
step left (`back 2` in the same history) the start is still the landing,
and one index too far fails. Replays, 0 unexplained each: r3deep1,
r3deep24301, r3deep24301b, r4deep1, r4deep24301, r3case1395, and run 2's
deep1, deep2 and deep24301.

**Results after the fix** (`$G/logs/fix1b/status.txt`; seeds
`$G/seeds/prf1-seeds.exit`, `slowf1-seeds.exit`). Every check exits 0. Of
the 21 PR seeds, d, 1 to 16 and 18 to 20 exit 0 (7, 9, 11: 592, 583 and
707 s; the rest 32 to 104 s); **17 exits 1** on `pr17l`, its spec equal
to run 5's, byte for byte (`$G/fix1/spec17.txt`). No deep seed was run.

**Logged, not fixed.**

1. Row a's knock-on entries establish cause by adjacency only: an
   over-cancel in the pass after a re-run's write is admitted.
2. `staleLed` reads only 1.35's timeline: a 2.0 invalidation of a
   derivation 2.0 never computed is admitted.
3. `beforeRead`: nothing ties the compute to the watch's
   `includeDerivations` (as L12's `by: -1` entries).
4. `swapped`: one opposite pair excuses any number of pairs in the step.
5. Row (be)'s snapshots are 2.0's own earlier records, never 1.35's facts.
6. Three negative self-tests pass with their condition removed:
   `l13-gate-run5.test.ts`:407, `l13-gate-run4.test.ts`:317 and :332.
7. Mutation shard `l13-subpaths`: no `tests/` file imports `/migration` or
   the core/types/adapter-utils helpers, so expect no Stryker coverage
   there.

## The letters introduced at L13

A self-check: every row letter first used at L13, and where it is defined.
The highest letter in use before L13 was (ce) (GATE-11, U18). `git grep`
over `packages/`, `.github/` and the RFC branches finds no row lettered
above (cg); the strings `(ch)`, `(cp)` and `(cs)` found there are code.

| Letter | Row | Defined in | Decided |
| --- | --- | --- | --- |
| (bz) | A test system's three flags read the live system | The L13 RFC (`rfc-l13-subpaths.md`) | Taken, 2026-11-15 |
| (ca), (cb), (cc) | `eventHistory`, `createFakeTimers`, the worker's unknown message | The L13 RFC | Declined, 2026-11-15 |
| (cd) | **Not an L13 row.** A retired module's resolver write never lands in a replacement module's fact | GATE-9 (#424) | 2026-11-17 |
| (ce) | **Not an L13 row.** A constraint's `unregister` keeps the removed rule's `whenSpec` | GATE-11, U18 | 2026-11-17 |
| (cf) | An unknown constraint id prints nothing in production | This file; pins `l2-controls-nullish-pins-oracle-production` and core-next `l13-gate-rows` | Taken, 2026-11-27 |
| (cg) | A failed with-results batch under "throw" is reported once | This file; `diff/divergences.json` group `row-cg` | Taken, 2026-11-28 |

Run 1 wrote (cd) for the production-silent row. Run 2 renamed it to (cf)
in the two pin files' comments and titles, the core-next `l13-gate-rows`
describe, the generated layer files and the ratchet (the title is new on
this branch, so no `removed` entry is needed). The real row (cd)'s tests
and entries were not touched.

## The stock cases

`contracts/api-surface-next.test.ts` has cases about a name at an unbuilt
layer. At `current` L13 no layer is unbuilt, so the made-up stock name had
nothing above it and three stock cases failed, with a fourth ("/testing,
stub entries") for the same reason. Each now runs in its in-memory world at
a fixed lower `current`, the newest layer but one (L12); the misplaced-layer
case runs one lower still (L11).

**Each still fails when its rule is disabled** (`$G/mut.sh`,
`$G/logs/mut.txt`; each rule in `contracts/lib/next-surface.ts` replaced by
`false`, the test run, the file restored):

| Rule disabled | Cases that fail |
| --- | --- |
| A listed name whose layer is built fails | "a missing unbuilt-layer export is accepted, and fails once its layer is built" (and the built-layer case) |
| A missing name the list does not have fails | "a name removed from next-unshipped.json that core-next does not ship fails", and the three "may not be dropped" cases |
| A name listed at the wrong layer fails | "a next-unshipped.json entry listed at the wrong unbuilt layer fails" |

## U16

The surface scenario showed 25 differences on `./internals`. **Every one is
one of the 13 removals the owner approved on 2026-11-03**
(`contracts/api-changes.json`); none is unapproved. 1.35 exports 26 names
and 2.0 exports 13; the scenario wrote them as one sorted list, so the 13
removals moved every later position, 1 to 25. No name is added on 2.0, no
shared name changes kind, and the six other entries' lists are identical.
`$G/u16.md` lists all 25 with the removal behind each. The scenario now
writes `/internals` one record per name, so each removal is one missing
record with its own signed entry.

## The pins

Every pin passes on 1.35 (`conformance:v1`) and on 2.0 (`v2`, `v2:dist`,
and the production projects where it is a production pin).

| Pin file (ported from `packages/core/src/**/__tests__`) | What it pins |
| --- | --- |
| `tests/utils/l13-testing-pins-oracle.test.ts` | (bz), the shared part: the three flags are own members and read false, false, true before `start()`. 2.0's side: core-next l13a-testing "row (bz), single test system > isRunning, isInitialized and isSettled read the live system", its namespaced twin, "the three stay own enumerable members, as the spread left them" and "the row covers those three only: every other member is 1.35's spread" |
| `tests/utils/l13-gate-rows-pins-oracle.test.ts` (2) | (as) through `/testing`, the shared part: before the batch window closes and after the handler has finished, `settleWithFakeTimers` and `waitForIdle(30)` return. 2.0's side: core-next l13-gate-rows "row (as) through /testing" (2) |
| `tests/adapters/l13-gate-worker-pins-oracle.test.ts` (4) | The worker batch fold: a batched write posts one `FACT_CHANGED` per run of one key, with the run's first `prev` and last value. Row z, the shared part: SETTLE with nothing in flight, SETTLE answered once the resolver finishes, DESTROY after SETTLE posts DESTROYED. 2.0's side: core-next l13-gate-rows "row z through /worker" |
| `tests/core/l2-controls-nullish-pins-oracle-production.test.ts` (+1) | (cf), the shared part: an unknown constraint id on a system with constraints does nothing and does not throw. 2.0's side: core-next l13-gate-rows "row (cf): an unknown constraint id is silent in production" (2), and l13-gap-constraint-controls |
| `tests/core/l13-selector-tracking-pins-oracle.test.ts` (12) | Below |

**`runTrackedSelector`'s keys** (1.35's values, from the L13b probes):

- a spread copy, `Object.create`, a `Proxy` wrapper and `Object.assign` of a
  system report the same keys as the system;
- a `createTestSystem` result reports the facts and derivations read;
- a read of `system.derive` outside the selector's proxy is a fact key with
  the prefix; `in` and an unknown name record nothing;
- a selector inside a derivation reports its own keys, and the derivation
  does not depend on what the selector read;
- a selector on system A that reads system B reports B's fact and
  derivation among its fact keys.

**The shared tracker keeps each system's reads apart:**

- a system created, read and destroyed inside a derivation, inside a
  constraint's `when`, and inside a resolver;
- a write to another system inside a derivation or a `when` runs that
  system's listeners at once (a nested flush). The outer fact a listener
  reads becomes a dependency of the derivation or constraint, on both
  engines; the other system's facts do not;
- a listener of another system that throws inside a derivation;
- a subscriber called during a write (a synchronous listener).

An effect body never runs inside another system's derivation through the
public API (a pass starts on a microtask), so the throwing nested call
pinned is a listener.

**Two fail under a matching mutation of core-next** (`$G/mut.sh`,
`$G/logs/mut.txt`; the source file changed, the pin run on `conformance:v2`,
the file restored):

| Mutation | Pin that fails |
| --- | --- |
| `runTrackedSelector` runs its frame without the system's graph (`adapter-utils.ts`) | "a selector inside a derivation reports its own keys and does not make the derivation depend on what it read" |
| The worker's fold keeps the last `prev` of a run, not the first (`adapters/worker.ts`) | "a batched write folds each run of one key into one FACT_CHANGED: the run's first prev and its last value" |

## The mutation scope (B3)

A `gate: L13` run of `mutation-nightly.yml` can now mutate the five L13
files: `utils/testing.ts`, `utils/migration.ts`, `adapter-utils.ts`,
`core/types/adapter-utils.ts` and `adapters/worker.ts`.

- `mutation-score.ts` keyed every file by its basename, and two of the five
  are named `adapter-utils.ts`. `fileKey` now keys a file outside
  `packages/core/src/core/*.ts` by its path under `packages/core/src/`;
  a core file keeps its basename, so no existing row or triage file moves.
- `MUTATION.md` has an L13 row for the five.
- The workflow has a shard `l13-subpaths` at L13, and a `gate: L13` run
  also runs it (every other gate still runs only the shards below it).
- `mutation-shards.test.ts` checks the five files against the Stryker
  config, the shard and the row, with four new drift cases.

**CI confirmation pending.** The coordinator dispatches the `gate: L13` run
after pushing. Nothing here ran Stryker on the five files.

## Sizes against A1

`pnpm --filter @directive-run/core-next size:check` exits 0.

| Fixture | core-next | Cap | 1.35 |
| --- | --- | --- | --- |
| **all-in** (seven entries, one bundle) | **95,515 B** | 95,525 B; A1's ceiling 96,678 B | **97,555 B** |
| minimal | 45,093 B | 45,103 B | 49,313 B |
| two-module | 45,188 B | 45,198 B | 49,414 B |
| aperture | 49,985 B | 49,995 B | 53,871 B |
| full-entry | 64,848 B | 64,858 B | not measured by the script |
| floor | 11,347 B | 11,357 B | has no 1.35 form |

The all-in is 95,515 B: 1,163 B under A1's 96,678 B and 2,040 B (2.1%)
smaller than 1.35's 97,555 B. Both parts of A1 hold. 1.35's all-in measures
97,555 B, 28 B over the RFC's 97,527 B figure (L13-pre's note).

## The selector bench

`pnpm --filter @directive-run/core-next bench:system --only selector-1000`:
core-next takes **1.03** times 1.35's time per call (347 ns against 336 ns;
3% slower; the run's range 0.98 to 1.07; cpu median 1.03, cpu minimum 1.02).
The accepted bar is 1.04 ("Accept 1.02-1.04 (Recommended)", 2026-11-27).
Not a stop. The machine was not idle: load average 5.3 on 14 cores, with
another project's job on one core, and nothing of this gate running.

**Run 2's rerun** (2026-11-29, `$G/logs/bench-selector-2.log`): **1.04** (349 ns against 337 ns; 4% slower; range 0.97 to 1.27; cpu median 1.03, cpu minimum 1.02). At the bar, not above it: not a stop. The machine was again not quiet (load average 15 to 20 on 14 cores, other projects' jobs running), which the wide range shows. **A fully quiet rerun is still owed.**

**Run 3** did not rerun it: `uptime` showed load averages of 6.8, 6.1 and 5.1 on 14 cores when the gate's own runs had ended, above the "under 2" a quiet run needs. So the record stands at 1.03 (load 5.3) and 1.04 (load 15 to 20), both at or under the bar, and **a quiet rerun is still owed**.

## Seed 17

**PR seed 17's L13 counterexample is the known `pr17l`.** Its shrunk spec is
equal, field for field, to GATE-12's saved `pr17l.json`
(`~/dev/directive-notes/l12gate/r5/specs/pr17l.json`), in run 1 and again in
run 2 on the final tree. It fails in the same phase (plugins, L12) with the
same 2 differences: step 14's history record is `ids` [1, 3], `index` 1 on
1.35 and `ids` [1, 2], `index` 0 on 2.0. A replay of the saved spec on the
final tree leaves the same 2 unexplained (`$G/r2/replay/f-pr17l.json`). It
is row (ay)'s variant after a paused goTo, as GATE-12 diagnosed. Seed 17
stays on the nightly report list (the owner's 2026-11-27 answer) and does
not block.

## The deep seeds

Deep seeds 1, 2 and 24301 ran once, in run 1, in report mode (5,000 runs,
8 GB heap; `$G/deep/`). Each exits 1. Run 2 read them and did not rerun
them: the (cg) entries can only explain more, and none of the differences
below is an error report.

**Reported batched cases** (report mode; they do not fail the run):

| Seed | Cases | New at L13 |
| --- | --- | --- |
| 1 | 5 (cases 857, 1028, 1395, 2195, 2816) | None. Each is GATE-12's 1/1 to 1/5: same case number, same difference count |
| 2 | 8 | One. 2/1 to 2/7 are GATE-12's (2/4 is its "up to L12" case 1614, now case 1622 of "up to L13": eight more pinned cases run first). **2/8 is new** |
| 24301 | 4 (cases 422, 2654, 3053, 1077) | None. They are GATE-12's 24301/1, /3, /4 and /5 (case 1069, now 1077). GATE-12's 24301/2 (case 687, quirk b's batch pairing) no longer fails: the L12 run-5 entries cover it |

- **2/8, new: untriaged.** Plugins phase, case 631, 26 differences, all in
  two `ledger` steps' records (steps 7 and 17): `prevHash` of each listed
  entry and one `ts`; both engines' ledgers verify and hold the same entry
  count. It has the record shape of 2/7, which the L12 principal review
  triaged as row (as)'s knock-on (a batch call starting one window earlier
  on 2.0). Not confirmed for this case (`$G/deep/r-2/case-8.json`).

**Hard failures: three stops.** Each seed also has one failure in a case
with no batched resolver. None is row (cg)'s shape (no error report differs)
and none is `pr17l`'s (no paused goTo). Each replays the same on the final
tree (`$G/r2/replay/f-deep*.json`, with both traces beside it as
`.v1.jsonl` and `.v2.jsonl`; specs `$G/r2/specs/deep*.json`).

| Seed | Phase | Differences | What differs |
| --- | --- | --- | --- |
| 1 | up to L13 | 4 | A derivation's compute (`onDerivationCompute` and `derivation.compute`, `d1`) is extra on 2.0 in step 9 (sync) and missing in step 11 (async): 2.0 computes it two steps earlier. A fact-including watch is installed, a `define` step registers a derivation, and `l12-fuzz-bx-external-watch-extra` is used. Row (bx)'s moved-compute entries cover one step earlier, not two |
| 2 | plugins (L12) | 8 | The same shape twice: `z1`'s compute extra in step 12 and missing in step 14; extra in step 18 and missing in step 19. History and a fact-including watch are on; a `define` step registers a derivation between two goTo steps |
| 24301 | plugins (L12) | 14 | A `back` by 2 steps in step 22, after a changeset (`begin` to `end`) and a `back` by 1: 1.35 restores only `when`; 2.0 restores `f0`, `f1` and `when`, with two more notifications, another `onHistoryNavigate` target and another history `index` |

Seeds 1 and 2 look like row (bx)'s knock-on at a longer distance, and
24301 like a history-navigation difference after a changeset; neither
reading is confirmed, and nothing was signed for them. Under A2 ("Gate on
short seeds; deep runs report (Recommended)", 2026-11-09) deep runs do not
gate, so the PR seeds decide the gate; these three need triage before L13
is called closed.

## Results

**Run 5, on the final tree** (`$G/logs/r5c/status.txt` before the seeds;
`$G/logs/r5d/status.txt` after this file's edit; seeds
`$G/seeds/pr5-seeds.exit`, `slow5-seeds.exit`):

| Check | Exit | Notes |
| --- | --- | --- |
| Diff self-tests (`diff/self`) | 0 | 651 tests in 38 files: run 4's 637, none changed, and 14 new |
| `test:checks`, `check:expects`, census, `oracle:guard` | 0 each | 257 checks; census 456 fuzz cases, all on 2.0 too |
| Conformance typecheck, root biome | 0 each | |
| `ratchet --update` | 0 | No change; 3,173 |
| `oracle:update` | 0 | Last |
| The 21 PR seeds | 0, but 17 | d, 1 to 16, 18 to 20 exit 0 (7, 9, 11: 386, 614, 864 s; the rest 33 to 113 s). **17 exits 1** on `pr17l`: its spec equals run 4's, byte for byte |
| Deep seeds | — | Not rerun, by the owner's decision ("Run 5: the finish") |
| Replays | 0 | `r4deep1`, `r4deep24301`, `r3deep1`, `r3deep24301`, `r3deep24301b`: 0 unexplained each |
| `selector-1000` | — | Not rerun (load 6 to 11) |

**Run 4, on the final tree** (`$G/logs/r4a/status.txt` before the seeds;
`$G/logs/r4b/status.txt` after this file's edit; seeds
`$G/seeds/pr4-seeds.exit`, `$G/r4/deep/exits.txt`):

| Check | Exit | Notes |
| --- | --- | --- |
| Diff self-tests (`diff/self`) | 0 | 637 tests in 37 files: run 3's 611, none changed, and 26 new |
| `test:checks`, `check:expects`, census, `oracle:guard` | 0 each | |
| Conformance typecheck, root biome | 0 each | |
| `ratchet --update` | 0 | No change; 3,173 |
| `oracle:update` | 0 | Last |
| PR seeds d, 1, 2, 12, 17 | 0, but 17 | d, 1, 2, 12 exit 0 (61, 51, 42, 36 s). **17 exits 1** on `pr17l`: its spec equals run 3's, character for character. The other 16 were not rerun |
| Deep seeds 1, 24301 | 1, 1 | "Run 4: the deep seeds". Seed 2 (exit 0 in run 3) was not rerun |
| Replays | 0 | `r3deep1`, `r3deep24301`, `r3deep24301b`: 0 unexplained each |
| `selector-1000` | — | Not rerun (load 8.4) |

**Run 3, on the final tree** (`$G/logs/r3b/status.txt`; seeds
`$G/seeds/pr3b-seeds.exit`, `slow3b-seeds.exit`; after this file's edit,
`$G/logs/r3c-*.log`):

| Check | Exit | Notes |
| --- | --- | --- |
| Diff self-tests (`diff/self`) | 0 | 611 tests: run 2's 588, none changed, and 23 new |
| `test:checks`, `check:expects`, census, `oracle:guard` | 0 each | |
| Conformance typecheck, root biome | 0 each | |
| `ratchet --update` | 0 | No change |
| `oracle:update` | 0 | Last |
| The 21 PR seeds | 0, but 17 | d, 1 to 16, 18 to 20 exit 0 (7, 9, 11: 374, 544, 633 s). **17 exits 1** on `pr17l`: its shrunk spec equals the saved one, field for field |
| Deep seeds 1, 2, 24301 | 1, 0, 1 | "Run 3: the deep seeds" |
| Replays | 0 | The three run-2 specs and their shrinks: 0 unexplained. `pr17l`: 2, as known |
| `selector-1000` | — | Not rerun (load) |

**Run 2, on the final tree** (`$G/logs/r2b/status.txt`, after the
re-lettering; the same checks exit 0 before it, `$G/logs/r2a/status.txt`):

| Check | Exit | Result |
| --- | --- | --- |
| `pnpm port` | 0 | |
| `ratchet --update` | 0 | +0, none lost; 3,173 |
| `oracle:update` | 0 | after the last harness edit; rerun after this file was added |
| `check:expects` | 0 | |
| `test:checks` | 0 | 257 passed |
| diff self-tests | 0 | 588 tests in 35 files (18 new, `l13-gate-run2.test.ts`); no earlier test's result changed |
| conformance `tsc --noEmit` | 0 | |
| `pnpm census` | 0 | 10 projects, 16,242 tests; 456 fuzz cases compared, all on 2.0 too |
| `oracle:guard` | 0 | |
| core-next `l13-gate-rows` | 0 | |
| Root `biome check .` | 0 | |
| No `node_modules` or `.vite` under the harness directories | 0 | |
| **All 21 PR seeds at L13** on the row (cg) harness, before the re-lettering (one at a time, nohup, 8 GB heap) | 1 | d, 1, **2**, 3, 4, 5, 6, 8, 10, 12, 13, 14, 15, 16, 18, 19, 20 exit 0 (300 s limit; 32 to 107 s; `$G/seeds/pr2-seeds.exit`); 7, 9, 11 exit 0 (1,800 s limit; 390, 532 and 668 s; `$G/seeds/slow2-seeds.exit`); **17 exits 1** on `pr17l` ("Seed 17") |
| PR seeds 2, 17 and the default seed, on the final tree after the re-lettering | 1 | 2 exits 0 (42 s); d exits 0 (94 s); 17 exits 1 on `pr17l` (88 s) (`$G/seeds/fin2-seeds.exit`). The other 18 were not rerun after the re-lettering: it changes entry ids, a group name and comments, not a rule |
| Replays (`$G/r2/replay/`) | 0 | `s2`, `s2plain`, `c0late`, `noc0`, `c0ok`, the "skip" and "retry-later" forms: 0 unexplained each. `pr17l`: 2, as known. The three deep hard failures: 4, 8 and 14, as in run 1 |
| Deep seeds 1, 2, 24301 | — | not rerun in run 2 ("The deep seeds") |
| `selector-1000` | 0 | 1.04, on a busy machine ("The selector bench") |

**Run 1, on f019617c** (`$G/logs/r3/status.txt`):

| Check | Exit | Result |
| --- | --- | --- |
| port, `ratchet --update`, `oracle:update`, `check:expects`, `test:checks`, diff self-tests, conformance `tsc`, census, `oracle:guard`, core-next `l13-gate-rows`, root biome | 0 each | ratchet +25, none lost; 3,173 |
| The 21 PR seeds at L13 | 1 | d, 1, 3 to 6, 8, 10, 12 to 16, 18 to 20 exit 0 (300 s limit); 7, 9, 11 exit 0 (374, 471 and 596 s); **2 exits 1** (12 differences; closed by row (cg) in run 2); **17 exits 1** on `pr17l` (`$G/seeds/pr-seeds.exit`, `slow-seeds.exit`) |
| Deep seeds 1, 2, 24301 (report mode) | 1 each | 983, 1,170 and 1,438 s; 5, 8 and 4 reported batched cases and one hard failure each ("The deep seeds"; `$G/deep/exits.txt`) |
| core-next `size:check` | 0 | "Sizes against A1" |
| `selector-1000` | 0 | 1.03 at load 5.3 |

## Stops

Run 1's stop, PR seed 2, is closed: the owner decided it on 2026-11-28 and
run 2 signed row (cg).

Run 2's stop, the three deep-seed hard failures, is closed: run 3 signed
them as rows (bx) and (be).

Run 3's stops, deep seed 1's and deep seed 24301's hard failures, are
closed: the owner approved a fourth run on 2026-11-30 ("Yes, run 4, sign
both (Recommended)") and run 4 signed them as row a's knock-on and row
(be)'s second form.

Run 4's stops, the two new long-seed hard failures, are closed: both
were triaged as row (bx) knock-ons, and on 2026-11-30 the owner answered
"Sign both, merge on short seeds (Recommended)". Run 5 signed four narrow
entries for them ("Run 5: the finish").

Open after run 5: none that gates. The long seeds were not rerun; they
report nightly, and their untriaged reported cases are listed under "Run
5: the finish".

No engine code was changed in any run.

## For the owner

Known open differences. None is pinned, signed or fixed here.

- `await system.events` never resolves, on both engines (`events.then`
  reads as a dispatcher). The unknown-event parity fix makes flat 2.0 hang
  as 1.35 does. Recommended earlier: a 2.0 row that blocks `then`.
- Two systems with a fact of the same name: on 1.35 anything in A that
  reads `B.facts.k` re-runs when A's own `k` is written. 2.0's effects and
  constraints do the same; 2.0's derivations do not.
- `isSettled` right after a write and a `destroy()`: 1.35 says false for
  one microtask, 2.0 true at once.
- `'toString' in system.derive` is true on 1.35 and false on 2.0.
- `watch()` of an unknown key warns twice on 2.0.
- `resolvers.register(x, undefined)` and then `inspect()` throws on 2.0;
  1.35 throws at `register`. A parity fix is owed.
- A nullish resolver or derivation definition: the error's timing and class
  differ (1.35 throws at `createModule`, and an `Error`; 2.0 at
  `createSystem` or first read, and a `TypeError`).
- The audit ledger's `verify()` weakness, on both engines.
- (bz)'s scope: the RFC's design note says "any other own getter" (`isReady`,
  `trace`); only the three named flags are built.
- N1, the beta question.

## Follow-ups

- The `gate: L13` mutation run, dispatched by the coordinator; its result
  goes here.
- `/principal` on L13 (the RFC's gate row).
- A fuzz step that puts `destroy()` in the same tick as a write: the driver
  flushes microtasks after every step, so neither a scenario nor the fuzz
  reaches a destroy with a pass still scheduled.
- Fuzz reach the L13 reviews listed: no polluted prototype, only declared
  events, no rule-less module calling constraint controls, no nullish
  definitions.
- `/migration` has one positive test and U17.
- `worker.d.ts` keeps 4 of 31 JSDoc blocks.
- Unbuilt, unlikely: a selector over a spread or `Proxy` copy inside that
  system's own derivation links the derivation on 2.0 (an extra recompute,
  never a stale value).
- Triage run 4's two deep-seed hard failures ("Stops"; `$G/r4/stops/`);
  then rerun deep seeds 1 and 24301.
- Triage the new reported cases 1/6 to 1/14, 2/8 to 2/11 and 24301's
  case 797.
- Row a's knock-on is signed for a cancelled run's five completion
  records only. A cancelled run whose write would have changed a fact
  leaves fact records too; no case shows one, and none is signed.
- A `forward` across a changeset is unsigned: no case shows one.
- Narrow `l7-fuzz-b-hook-onError-missing-batchFails` and its
  `onErrorRecovery` twin: they take row (cg)'s plain second report (no
  second resolver) although their reason describes quirk b's
  cancel-then-error. Likewise `l2-quirk-b-hook-onError-missing` takes 1.35's
  own unpaired record in the pairing form and ends the case. With both
  narrowed, the two (cg) missing entries take the plain form themselves, and
  the pairing form needs an entry for the record left unpaired (as row t's
  `mispairedBy` twins). A narrowing: no new owner decision, a seed rerun.
- A fully quiet rerun of `selector-1000` (two busy runs so far: 1.03, 1.04).
- The reported batched cases GATE-12 lists stay as it lists them (1/1 to
  1/5, 2/1 to 2/7, 24301/1 and /3 to /5).
- Seed 17 on the nightly schedule still needs the workflow change GATE-12
  names.
