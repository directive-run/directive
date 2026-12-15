---
"@directive-run/query": major
"@directive-run/sources": major
---

For Directive 2.0. Both packages now need `@directive-run/core` 2.0 (peer
range `^2.0.0`). If you are staying on core 1.x, stay on query 1.x and
sources 1.x.

Core 2.0 asks for each entry in a module's `sources:` map to be wrapped in
`source()` from `@directive-run/core/source`. These two packages now do that
for the sources they create, so you do not need to import `source()` for them:

- query: `createQuery`, `createListQuery`, `createInfiniteQuery`,
  `createSubscription`, and everything built on them (`withQueries`,
  `createGraphQLQuery`, `createQueryModule`, `createQuerySystem`).
- sources: `sourceFromDOAlarm`, `sourceFromWebSocketMessage` and
  `sourceFromSupabaseChannel`. They now return a `SourceFeature`, which is
  still a `SourceDef`, and `sourceFromDOAlarm` keeps `tick()`.

Apart from upgrading core, you change nothing. Wrapping an entry a second time
is harmless. Two cases are still yours to handle:

- Sources you write yourself, including the `sources:` in the module config
  you pass to `withQueries`, need `source()`, as core 2.0's migration guide
  says.
- A copy of a returned source made with spread syntax (`{ ...def }`) drops the
  wrap. Pass the copy to `source()` again.
