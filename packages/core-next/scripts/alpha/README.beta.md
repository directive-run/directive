# @directive-run/core 2.0.0-beta.0

Directive is the constraint-driven runtime for TypeScript: you declare what
must be true, and the runtime makes it happen. This package is the 2.0
engine, packed as a tarball for testing. It is not on npm, and the stable
line (1.x, on npm as `latest`) is unchanged.

## Install

Install the file, not an unpacked directory (a directory install can make a
bundler see the package twice):

```bash
npm install ./directive-run-core-2.0.0-beta.0.tgz
```

To upgrade 1.35 code, use the codemod from the matching CLI tarball:

```bash
npm install -D ./directive-run-cli-2.0.0-beta.0.tgz
npx directive migrate 2 src
```

## What changed from 1.35

Ten optional parts of the engine are now imports. You pass each part you use
to `createSystem` under its own key, or wrap one definition with it. A part
you do not import is not in your bundle.

| You use | Pass this | Import from |
|---|---|---|
| `system.history` | `history: history()` | `@directive-run/core/history` |
| `system.trace` | `trace: trace()` | `@directive-run/core/trace` |
| `system.inspect()` | `inspect: inspect()` | `@directive-run/core/inspect` |
| `system.observe()` | `observe: observe()` | `@directive-run/core/observe` |
| `system.meta` | `meta: meta()` | `@directive-run/core/meta` |
| the dynamic `register`, `assign`, ... members | `dynamic: dynamic()` | `@directive-run/core/dynamic` |
| `getDistributableSnapshot()` | `distributable: distributable()` | `@directive-run/core/distributable` |
| a module `sources:` entry | `source(def)` | `@directive-run/core/source` |
| a resolver's enabled `batch:` | `batch({ ... })` | `@directive-run/core/batch` |
| a definition written as data | `predicates: predicates()` | `@directive-run/core/predicates` |

Using a part you did not pass throws an error whose `code` is
`E_FEATURE_MISSING`, in development and production builds alike; the
development message names the import to add. Calling a member of a part you
did not pass is also a TypeScript error. Check for the code, not the wording:

```ts
import { hasFeature } from "@directive-run/core";
import { history } from "@directive-run/core/history";

if (hasFeature(system, history)) {
  system.history.goBack();
}
```

The seven 1.35 entry points (`@directive-run/core`, `/plugins`, `/testing`,
`/internals`, `/worker`, `/migration`, `/adapter-utils`) load with `import`
and `require` and export 1.35's names, except a few low-level engine
factories on `/internals` that 2.0 does not have.

## Links

- Upgrade guide: `packages/core-next/MIGRATION.md` in the source
- Documentation (1.x): https://directive.run
- Source: https://github.com/directive-run/directive (`packages/core-next`)
- Issues: https://github.com/directive-run/directive/issues

Licensed MIT OR Apache-2.0.
