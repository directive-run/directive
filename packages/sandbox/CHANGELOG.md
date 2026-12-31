# @directive-run/sandbox

## 0.5.0

### Minor Changes

- [#495](https://github.com/directive-run/directive/pull/495) [`8df35ee`](https://github.com/directive-run/directive/commit/8df35eea55b1b85534b753151cd230cc7f00962e) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Snippets now run on Directive 2.0: `runInSandbox`, and the MCP server's
  `run_in_sandbox` tool, load `@directive-run/core` 2.0.

  What you change: write snippets with the 2.0 imports. An optional part comes
  from its own subpath and is passed to `createSystem`, for example
  `createSystem({ module, history: history() })` with `history` from
  `@directive-run/core/history`. The sandbox accepts these subpath imports. To
  convert a 1.x snippet, run `npx @directive-run/cli migrate 2` over it.

### Patch Changes

- Updated dependencies [[`a45f1a3`](https://github.com/directive-run/directive/commit/a45f1a3366fc53d8f35f6b01dd681ac4d5057434)]:
  - @directive-run/core@2.0.0

## 0.4.29

### Patch Changes

- [#178](https://github.com/directive-run/directive/pull/178) [`ae6fdc0`](https://github.com/directive-run/directive/commit/ae6fdc086015286f251e002ec45cfc91957b9cda) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Package metadata: each export now declares types per condition (`.d.cts` for `require`), so CommonJS consumers get CommonJS type declarations instead of the ESM ones. The repository URL now uses the `git+https://…git` form. No runtime change.

- Updated dependencies [[`7eb552d`](https://github.com/directive-run/directive/commit/7eb552d071036804b116527d4ef8458b6c838111), [`ae6fdc0`](https://github.com/directive-run/directive/commit/ae6fdc086015286f251e002ec45cfc91957b9cda)]:
  - @directive-run/core@1.36.0

## 0.4.28

### Patch Changes

- Updated dependencies [[`f372f1f`](https://github.com/directive-run/directive/commit/f372f1f6e00dd10f36fbce49c2453e248ecf1f59), [`c16ce1f`](https://github.com/directive-run/directive/commit/c16ce1f8b922027bd2365fa924323279a94437f0), [`c0b5dbb`](https://github.com/directive-run/directive/commit/c0b5dbbaec6e348caf700dc246314c204e2f9d8d), [`856098c`](https://github.com/directive-run/directive/commit/856098c1233e2691b4b5d5b0acbef597f5786da9), [`a41aea3`](https://github.com/directive-run/directive/commit/a41aea3994204fc9c6e74acb3a8f45be076df5fa), [`10faae5`](https://github.com/directive-run/directive/commit/10faae51d44832a444d6b4f6e1ba11bf9e2bf5c1), [`77437ad`](https://github.com/directive-run/directive/commit/77437ad720a2b53efe5df3547c1c98f852092079)]:
  - @directive-run/core@1.35.0

## 0.4.27

### Patch Changes

- Updated dependencies [[`1448b68`](https://github.com/directive-run/directive/commit/1448b6816da5d79ff35534c8d3ba68ce7f51218e), [`4c2289b`](https://github.com/directive-run/directive/commit/4c2289b62e61bdc62365206376b16daf2755b2b4), [`cce0b99`](https://github.com/directive-run/directive/commit/cce0b99858773172fc36e98a6cf3b1a308deb036), [`b44e6e2`](https://github.com/directive-run/directive/commit/b44e6e2fddfb123bd7cd604f787e9815ac1cea29), [`c528613`](https://github.com/directive-run/directive/commit/c5286133a59c3ccf2d3bf117a612cd4f266043fa)]:
  - @directive-run/core@1.34.1

## 0.4.26

### Patch Changes

- Updated dependencies [[`1ab02c2`](https://github.com/directive-run/directive/commit/1ab02c2aa712c7c56083ce8823b7475d1bcc9a55), [`49e5de5`](https://github.com/directive-run/directive/commit/49e5de5b462200c9e88d80b64c9ee4096dc76039), [`20fe678`](https://github.com/directive-run/directive/commit/20fe678433aaaf8dcc5e9b9d3b3744a3380f1eb7)]:
  - @directive-run/core@1.34.0

## 0.4.25

### Patch Changes

- Updated dependencies [[`80f0f20`](https://github.com/directive-run/directive/commit/80f0f20f31a9d435f75da0d271b06aba67f9f282)]:
  - @directive-run/core@1.33.1

## 0.4.24

### Patch Changes

- Updated dependencies [[`4d2bc0d`](https://github.com/directive-run/directive/commit/4d2bc0da3d7ba7429058217d6ced18b78a9ae227)]:
  - @directive-run/core@1.33.0

## 0.4.23

### Patch Changes

- Updated dependencies [[`5aa8e67`](https://github.com/directive-run/directive/commit/5aa8e67613754d764fbc60eff326ac5040488fb3)]:
  - @directive-run/core@1.32.0

## 0.4.22

### Patch Changes

- Updated dependencies [[`c46845c`](https://github.com/directive-run/directive/commit/c46845cabe6fabae56dab68c0112f4a0824109b4)]:
  - @directive-run/core@1.31.3

## 0.4.21

### Patch Changes

- Updated dependencies [[`7accf96`](https://github.com/directive-run/directive/commit/7accf96337f8235f10f623a6ea724331c57ed5d6), [`3845d7f`](https://github.com/directive-run/directive/commit/3845d7ffcbb5b0e0d767ad3441c78ac159f570c4)]:
  - @directive-run/core@1.31.2

## 0.4.20

### Patch Changes

- Updated dependencies [[`7a408e0`](https://github.com/directive-run/directive/commit/7a408e0d6f9b71b9e93c837972cd94d676a2c1ed)]:
  - @directive-run/core@1.31.1

## 0.4.19

### Patch Changes

- Updated dependencies [[`c943307`](https://github.com/directive-run/directive/commit/c943307630366ef1c5a36d2854629345d6a2ff6b), [`b37fc2e`](https://github.com/directive-run/directive/commit/b37fc2e0b0f807e0257fe0b20684e68989a76f9e)]:
  - @directive-run/core@1.31.0

## 0.4.18

### Patch Changes

- Updated dependencies [[`9e9445d`](https://github.com/directive-run/directive/commit/9e9445d343e134b84dd9a6b67af6daa661030905), [`fedff2a`](https://github.com/directive-run/directive/commit/fedff2aac07e72c2f215a23dd7497a25a4df1580)]:
  - @directive-run/core@1.30.0

## 0.4.17

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.29.5

## 0.4.16

### Patch Changes

- Updated dependencies [[`1c2355f`](https://github.com/directive-run/directive/commit/1c2355feccba001f2b195d9b2a3aa06865ba6aff)]:
  - @directive-run/core@1.29.4

## 0.4.15

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.29.3

## 0.4.14

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.29.2

## 0.4.13

### Patch Changes

- Updated dependencies [[`f10770d`](https://github.com/directive-run/directive/commit/f10770d429a0ccdb16daccaa6615c11bfe37efba)]:
  - @directive-run/core@1.29.1

## 0.4.12

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.29.0

## 0.4.11

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.28.1

## 0.4.10

### Patch Changes

- Updated dependencies [[`044822c`](https://github.com/directive-run/directive/commit/044822cc70894b35b5d5f1840e31b19143433d21), [`a7ad568`](https://github.com/directive-run/directive/commit/a7ad568919781912c0586a3027c18dabcfebc77c)]:
  - @directive-run/core@1.28.0

## 0.4.9

### Patch Changes

- Updated dependencies [[`5ab1a18`](https://github.com/directive-run/directive/commit/5ab1a180c8b5d5f3008199d3403db5c44ad3af1d)]:
  - @directive-run/core@1.27.1

## 0.4.8

### Patch Changes

- Updated dependencies [[`b0dbc08`](https://github.com/directive-run/directive/commit/b0dbc08b4fd6bcea0dcfc1f7f9d6b13fdbf60428), [`de2aae1`](https://github.com/directive-run/directive/commit/de2aae1e433803d0bfd72fe93115d0b9edac4863), [`7eb69c7`](https://github.com/directive-run/directive/commit/7eb69c76857308c31aeb9ab66ce60fb4228c54df), [`6e0df93`](https://github.com/directive-run/directive/commit/6e0df93745a9b529e9658714ac9570506c5b4d9b), [`a4170d0`](https://github.com/directive-run/directive/commit/a4170d0109a4693b230826f8782a97d401a4012e), [`6fbc101`](https://github.com/directive-run/directive/commit/6fbc101c6403eddc918fb080b122f964365a1a76)]:
  - @directive-run/core@1.27.0

## 0.4.7

### Patch Changes

- Updated dependencies [[`0cf97dd`](https://github.com/directive-run/directive/commit/0cf97dd41e4097d1a1aa1fc6f9e778539ef8bfea)]:
  - @directive-run/core@1.26.0

## 0.4.6

### Patch Changes

- Updated dependencies [[`fe46967`](https://github.com/directive-run/directive/commit/fe469672716e34f0747e84c551e22d142fd98a54), [`568f755`](https://github.com/directive-run/directive/commit/568f75520c36ba5085f650798ab624e717dabe8b), [`2996a18`](https://github.com/directive-run/directive/commit/2996a182b99c91270b1eacde3179918cb17a020a), [`8b27b86`](https://github.com/directive-run/directive/commit/8b27b862b4df60ce941e9620d7a315e1340d85be)]:
  - @directive-run/core@1.25.0

## 0.4.5

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.24.1

## 0.4.4

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.24.0

## 0.4.3

### Patch Changes

- [`3a86db7`](https://github.com/directive-run/directive/commit/3a86db7a9ff55cff81150eadc766ae3ca47e5790) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Bump `vitest` to `^3.2.6` across every package that pins it directly, closing GHSA-9crc-q9x8-hgqq (arbitrary file read via Vitest's UI server prior to 3.2.6). Dev-dependency only — no runtime code ships to consumers changes. The full workspace test suite (5,383 tests across 195 files) runs green on 3.2.7.

  Per-package `test` scripts now delegate to the workspace root (`cd ../.. && vitest run packages/<name>/`) to match Vitest 3's cwd-relative `include` resolution.

- Updated dependencies [[`3a86db7`](https://github.com/directive-run/directive/commit/3a86db7a9ff55cff81150eadc766ae3ca47e5790)]:
  - @directive-run/core@1.23.1

## 0.4.2

### Patch Changes

- Updated dependencies [[`7fe108a`](https://github.com/directive-run/directive/commit/7fe108a430ad58b76dc737ab2a5dc5731047085f)]:
  - @directive-run/core@1.23.0

## 0.4.1

### Patch Changes

- Updated dependencies [[`d85fa45`](https://github.com/directive-run/directive/commit/d85fa4569e6fcf7a15be0f896dfe2aaf3b226ccc), [`cb05d88`](https://github.com/directive-run/directive/commit/cb05d88f5c01e30bc4bf7e69903a0f8f3be26664), [`b7ce8a9`](https://github.com/directive-run/directive/commit/b7ce8a99f97d73e98348610bfb1685ec1c765026), [`d39a9c6`](https://github.com/directive-run/directive/commit/d39a9c61ffcb2e89ee369042e3030cbd4d1096be)]:
  - @directive-run/core@1.22.0

## 0.4.0

### Minor Changes

- [`0c2d306`](https://github.com/directive-run/directive/commit/0c2d30637d854098286980309a00f2152c9997d4) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Per-process worker cap, AbortSignal plumbing, DNS-rebinding narrowing, and host-path leak coverage.

  **New: `setMaxConcurrentWorkers(n)`.** Caps the per-process worker pool. Each worker reserves ~32 MB of heap + a thread; without a cap, a burst from many distinct IPs (each within any per-IP rate limit) can each spawn their own worker and OOM the host. Calls beyond the cap queue FIFO. Defaults to `navigator.hardwareConcurrency` (falls back to 4). Pass `Infinity` to disable.

  **New: `signal` on `RunInSandboxInput`.** Pipe your HTTP request's `AbortSignal` (Next.js, Express, etc. all expose one) through to `runInSandbox`. A client that disconnects mid-flight releases its worker slot immediately. Without this, abandoned callers leak phantom waiters into the queue and the pool eventually deadlocks at saturation.

  **DNS-rebinding narrowing.** `checkResolvedAddresses` now pre-resolves the hostname via `dns.lookup({ all: true })` and rejects when any returned address lands in a private range. The bare hostname check missed this entirely. The TOCTOU is narrowed (Node's fetch resolves a second time at socket-connect; an attacker with a 0-TTL record can still rotate between checks) — full closure requires an `undici.Agent` with a custom `connect.lookup` and is tracked as a follow-on.

  **Host-filesystem-path sanitization.** Worker error reports now strip POSIX (`/Users/<name>/`, `/home/<name>/`, `/private/var/`, `/var/task/`, `/tmp/`, `/opt/`, `/usr/local/`) AND Windows + UNC (`C:\Users\<name>\`, `D:\a\_work\…`, `\\server\share\…`) paths before crossing the worker→host→client boundary. Without this, every sandboxed exception leaks the host environment's filesystem layout — fingerprintable by any sandbox client.

  **`/api/sandbox` consumers**: add `signal: request.signal` to your `runInSandbox(...)` call and `setMaxConcurrentWorkers(N)` at module-init to pick up the slot-leak defence end-to-end.

- [`0444f55`](https://github.com/directive-run/directive/commit/0444f557f068d6d22fd921fe0eac21c99cca766c) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Convergence release closing HIGH + MAJOR issues from the prior fix batch.

  ## sandbox — post-acquisition signal wiring + sanitizeStack export + expanded coverage

  **Post-acquisition AbortSignal wiring.** The previous release plumbed `signal` only through the `acquireSlot` queue wait. After the slot acquired, the signal was dropped — a client that disconnected mid-execution still tied up the slot for the full `timeoutMs` (up to 10 s). Now the signal also fires `worker.terminate()` on the running worker so the slot frees immediately. The docstring's "released immediately on disconnect" contract is now accurate end-to-end.

  **`sanitizeStack` is now a public export.** Consumers building custom error-routing (Sentry integrations, audit-log middleware) previously couldn't strip host filesystem paths from `SandboxResult.errors[]` before logging. The function is now exported from `@directive-run/sandbox` directly:

  ```ts
  import { sanitizeStack } from "@directive-run/sandbox";
  logger.error(sanitizeStack(result.errors.join("\n")));
  ```

  **Extended path coverage.** The sanitizer now strips `/app/` (Heroku/Render/Docker), `/srv/` (Linux deploy), `/workspace/` (Codespaces/GitHub Actions), `/data/` (volume mounts), `/etc/` (configs), and `/root/` (root home) on top of the POSIX + Windows + UNC patterns. 7 new regression tests.

  **`@example` block** added to `setMaxConcurrentWorkers`.

  ## core — `SourceDropReason` adoption completion

  Two inline copies of the drop-reason union survived the previous round:

  - `SystemInspection.sources[i].lastDropReason` (`types/system.ts`)
  - `SourceDispatchResult.reason` (`core/sources.ts`)

  Both now reference `SourceDropReason`. The four surfaces that report drops (inspect row, plugin hook, plugin manager emit, observation event) are finally unified — a new reason added to the shared type now propagates everywhere at compile time.

  ## lit — deprecated aliases as function wrappers

  `export const createModule = createModuleController` and `export const useHistory = getHistory` swallowed the `@deprecated` JSDoc strikethrough in older VS Code, Vim+coc, and JetBrains < 2024.1. Both aliases are now thin function wrappers so the deprecation marker renders in every TS-aware editor.

  ## mcp — full JSDoc on `setMaxConcurrentLintWorkers`

  The MCP cap setter's JSDoc was a 3-line summary; the sandbox sister had the full WHY (per-worker heap cost, multi-client burst scenario, `Infinity` to disable). Brought them to parity with an `@example` block.

### Patch Changes

- Updated dependencies [[`3b4d36b`](https://github.com/directive-run/directive/commit/3b4d36b032289eccd426d65a9e2f0439521fcab8), [`dab3537`](https://github.com/directive-run/directive/commit/dab35376019c715066d5127b4ffce7d10729b9f4), [`0c2d306`](https://github.com/directive-run/directive/commit/0c2d30637d854098286980309a00f2152c9997d4), [`0444f55`](https://github.com/directive-run/directive/commit/0444f557f068d6d22fd921fe0eac21c99cca766c)]:
  - @directive-run/core@1.21.0

## 0.3.13

### Patch Changes

- Updated dependencies [[`8577c06`](https://github.com/directive-run/directive/commit/8577c06131385983321d2297cff1751e53baec3b)]:
  - @directive-run/core@1.20.2

## 0.3.12

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.20.1

## 0.3.11

### Patch Changes

- Updated dependencies [[`633e9a2`](https://github.com/directive-run/directive/commit/633e9a2bc19ee4450215b2ddc61d22590fd1d9d8), [`f0b8d77`](https://github.com/directive-run/directive/commit/f0b8d77c0bb415c0a6fe49c5f315c3be60bf6dd5)]:
  - @directive-run/core@1.20.0

## 0.3.10

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.19.7

## 0.3.9

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.19.6

## 0.3.8

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.19.5

## 0.3.7

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.19.4

## 0.3.6

### Patch Changes

- Updated dependencies []:
  - @directive-run/core@1.19.3

## 0.3.5

### Patch Changes

- Updated dependencies [[`f387316`](https://github.com/directive-run/directive/commit/f387316e5ab146b8ddd1a5eeee5d0fb8cb2ce57f)]:
  - @directive-run/core@1.19.2

## 0.3.4

### Patch Changes

- Updated dependencies [[`ec5be62`](https://github.com/directive-run/directive/commit/ec5be62a5744ae7b38972b9a74498173dc7bfe4c), [`018010e`](https://github.com/directive-run/directive/commit/018010e0ef64a839bd8521ba81696aa33823e68c)]:
  - @directive-run/core@1.19.1

## 0.3.3

### Patch Changes

- [#55](https://github.com/directive-run/directive/pull/55) [`9ffd758`](https://github.com/directive-run/directive/commit/9ffd7584914b93ca840ae84372fe3e83c75f29e8) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Five fixes to documented consumer-facing surfaces shipped in v1.18.0's `feat/source-primitive` work.

  ### Critical fixes

  **`createFactPIIGuardrail` not exported from `@directive-run/ai/guardrails`
  subpath.** The mandatory companion to `liveContext` was declared
  in `guardrails/index.ts` but the actual tsup entry for the subpath
  (`src/guardrails-export.ts`) didn't re-export it. Every recipe in
  `packages/knowledge/ai/ai-sources.md` (Sources × Security section)
  failed at import time: `Module '@directive-run/ai/guardrails' has no
exported member 'createFactPIIGuardrail'`. Now exported (function + the
  four public types: `FactPIIGuardrailMode`, `FactPIIGuardrailOptions`,
  `FactPIICategory`, `FactPIIMatch`). The internal JSDoc example in
  `fact-pii.ts` also referenced the wrong import path (`@directive-run/ai`
  instead of `@directive-run/ai/guardrails`) — corrected.

  **`@directive-run/sources` rejected by `@directive-run/sandbox`
  validator.** The sandbox validator's `ALLOWED_DIRECTIVE_PACKAGES` set
  didn't include `sources`, so every playground snippet, MCP
  `run_in_sandbox` call, and docs live runner that imported the umbrella
  package or either subpath (`@directive-run/sources`,
  `@directive-run/sources/supabase`, `@directive-run/sources/cloudflare`)
  hard-failed with `is not allowed in the sandbox` despite the umbrella
  shipping as part of v1.18.0. Added `sources` to the allowlist and added
  two-segment-subpath coverage to the validator test grid.

  **`sourceFromSupabaseChannel` unsubscribe fires-and-forgets
  `removeChannel`.** The adapter returned a sync unsubscribe that did
  `void client.removeChannel(chan)`, so `system.stopAsync()` resolved
  before the Supabase broker dropped the subscription. A subsequent
  `start → stopAsync → start` cycle double-subscribed because the broker
  still held the old channel when the new attach raced in. Per RFC 0009's
  `SourceUnsubscribe = () => void | Promise<void>` widening, the adapter
  now returns `async () => { await client.removeChannel(chan); }`. Engines
  using legacy sync `cleanupAll` still ignore the returned promise — same
  fire-and-forget behavior as before — but the broker drop is now
  observable to consumers using `stopAsync`.

  ### Documentation fixes

  **Broken cross-ref anchor.** `packages/knowledge/core/sources.md`
  linked to `ai-security.md#sources-pii--closing-the-fact-injection-bypass`
  with a single hyphen between "sources" and "pii". The actual GFM anchor
  generated from the heading `## Sources × PII — closing the fact-injection
bypass` has a double hyphen (`×` strips to a kept space). The
  highest-traffic cross-ref in the source primitive doc was landing on a
  404 anchor. Corrected to `#sources--pii--closing-the-fact-injection-bypass`.

  **RFCs 0005–0009 status flipped from Draft → Accepted.** All five RFCs
  still carried `Status: Draft (2026-06-07)` even though `sources.md` and
  `ai-sources.md` already cite them as shipped. Readers following the link
  saw Draft headers and concluded the feature was design-only. Status now
  reads: `Accepted — shipped 2026-06-07 in feat/source-primitive (PR #52,
merge ab97b028); pending v1.18.0 release`.

- Updated dependencies [[`5c7a2d6`](https://github.com/directive-run/directive/commit/5c7a2d60f71f527e9afd85a67afa36f61fc0bdfc)]:
  - @directive-run/core@1.19.0

## 0.3.2

### Patch Changes

- [`84117e8`](https://github.com/directive-run/directive/commit/84117e8203be19263da563ca2b3d9ea4ac4670d4) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Include the full stack trace, error `code`, and `cause` chain in `SandboxResult.errors` when the user's bundle throws during dynamic import. Previously only `err.message` was captured, which stripped the frame-by-frame location and made debugging crashes inside framework code (e.g. `createSystem`-time null derefs) impossible from the transcript alone. Facts-snapshot failures also now include their stack. No API change; only the strings inside `errors[]` get richer.

- Updated dependencies [[`08d84df`](https://github.com/directive-run/directive/commit/08d84dfe4ac558d2dd9013407e6b12a60ec6cfac), [`2109c31`](https://github.com/directive-run/directive/commit/2109c31b407dda9dbac5c587af745cb67f8b898e), [`ac879b5`](https://github.com/directive-run/directive/commit/ac879b5bbab111b27075da088826410064961b04), [`18c9a46`](https://github.com/directive-run/directive/commit/18c9a4651cdffc607ad4e570af1d4415470bd5a9), [`099490d`](https://github.com/directive-run/directive/commit/099490dc9cb20d85369a69933ab26ef561822585), [`f9a2181`](https://github.com/directive-run/directive/commit/f9a2181838c89585dc44b2b961df6d290b4b6dc2), [`38d950a`](https://github.com/directive-run/directive/commit/38d950af9f02d2281f3b7b08285a3685e8afb2c0)]:
  - @directive-run/core@1.18.0

## 0.3.1

### Patch Changes

- [`039f8c0`](https://github.com/directive-run/directive/commit/039f8c0d2138ac483f4e40b46a8882552a94a8f4) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Resolve the worker entry via a static `new URL("./worker.js", import.meta.url)` reference before falling back to `createRequire().resolve()`. Bundlers (Next.js `outputFileTracing`, esbuild, webpack) follow static URL references at build time and now include `worker.js` in the output bundle automatically — fixing "Cannot find module worker.js" 500s on Vercel, AWS Lambda, and Cloud Run without any consumer-side config. The fallback path preserves Vitest dev-mode resolution where `import.meta.url` points at the `.ts` source.

## 0.3.0

### Minor Changes

- [`4237df7`](https://github.com/directive-run/directive/commit/4237df771965e29f7f4eec3005d35811cc6d0fbc) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Closes the four critical issues remaining after v0.3.0's property-access bypass fix. This release lands the SSRF defense, Vercel-compatible temp-file location, facts-proxy console serialization, and derivations in the snapshot. Full audit at [docs/security/sandbox-audit-2026-06.md](https://github.com/directive-run/directive/blob/main/docs/security/sandbox-audit-2026-06.md).

  - **Temp-file location works on Vercel read-only FS.** Bundle now writes to `os.tmpdir()` (with a fallback to the package dir if `/tmp` is somehow unwritable). Bundler rewrites `@directive-run/*` imports to absolute `file://` URLs via `createRequire(...).resolve()` so the worker doesn't need a `node_modules` chain above the temp file. Unblocks `directive.run/api/run-sandbox` and any other deploy target with a read-only filesystem outside `/tmp`.
  - **SSRF wrapper.** New `installFetchWrapper()` patches `globalThis.fetch` in the worker BEFORE the user's bundle imports anything. Rejects loopback (127.0.0.0/8, `::1`, `localhost`), link-local (169.254.0.0/16 — includes AWS/GCP/Azure IMDS at `.169.254`), RFC-1918 private (10/8, 172.16-31/12, 192.168/16), multicast / reserved, IPv4-mapped IPv6 in literal or hex form (`::ffff:a9fe:a9fe`), and non-HTTP(S) protocols. Catches `@directive-run/query`'s internal fetch calls — the validator never saw them because they live in external module bodies.
  - **`console.log(system.facts)` no longer renders `{}`.** Worker's `captureConsole` now detects Directive's facts proxy via the `$store.toObject()` and `$snapshot()` escape hatches, serializes via the snapshot, falls back to `JSON.stringify` for non-Directive values. Pre-fix, `console.log("[start] facts:", system.facts)` rendered as `[start] facts: {}` because `JSON.stringify` on the FactsStore proxy returned `"{}"` while `result.facts` correctly held the snapshot — two contradictory views in the same response.
  - **Derivations in `SandboxResult.derived`.** Host pre-extracts derivation key names from source files via a brace/paren-balanced scanner that handles both multi-line and compact `derive: { isPositive: ... }` forms. Worker iterates `system.derive[key]` after settle for each key. Modules whose primary product is a derivation (`status`, `isReady`, `total`, etc.) now surface the computed value alongside facts.

  New unit suites at `__tests__/fetch-wrapper.test.ts` (18 cases — protocols, IPv4 ranges, IPv6 ranges, localhost variants) and `__tests__/key-extractor.test.ts` (8 cases — multi-line, single-line, multi-file dedupe, quoted-key tolerance). Extended `__tests__/run-in-sandbox.test.ts` with end-to-end derivation + facts-proxy verification.

  **Remaining critical work shipped in lockstep:** Origin allowlist + per-IP rate limit on `/api/run-sandbox` lives in the `directive-docs` repo; that commit ships alongside this release.

## 0.2.0

### Minor Changes

- [`51f721e`](https://github.com/directive-run/directive/commit/51f721eefc265d5f5d97120c6976556c39595d1c) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Widen the AST allowlist validator from the initial `@directive-run/{core,ai,query}` set to every consumer-safe `@directive-run/*` package, with an explicit denylist for build / CLI / sandbox-meta tooling.

  - **Allowed (16):** `core`, `ai`, `query`, `react`, `vue`, `svelte`, `solid`, `lit`, `el`, `optimistic`, `timeline`, `mutator`, `knowledge`, `scaffold`, `claude-plugin`, `lint` — anything an end-user Directive demo realistically composes from.
  - **Denied (4):** `cli` (uses `process.argv` + `fs.write`), `mcp` (speaks MCP over stdio, would let a sandboxed snippet open a transport), `sandbox` (sandbox-in-sandbox), `vite-plugin-api-proxy` (build tooling). Each gets a clear rejection message distinguishing "denied" from "not in allowlist."
  - Subpath imports like `@directive-run/ai/openai` and `@directive-run/react/hooks` are honored — the validator extracts the package segment before checking the allowlist.
  - Bundler's `external` list switched from the explicit three-package enumeration to a wildcard `@directive-run/*` so any allowlisted package resolves at worker runtime against the worker's `node_modules`.
  - 22 new validator tests covering each allowlisted package, subpath import handling, each denied package, and `@sizls/*` rejection (no current scope).

  No runtime-behavior change for snippets that were already passing (the v0.1.0 set is a subset of v0.2.0's). The strict-by-default rule documented in `validator.ts` was always "expand on real failures"; this is the first deliberate expansion.

- [`9801112`](https://github.com/directive-run/directive/commit/980111207191e013eb127f4e01349bd0aecc2115) Thanks [@jasoncomes](https://github.com/jasoncomes)! - **Security hotfix.** Closes critical AST property-access bypass in `@directive-run/sandbox@0.1.0` and `@0.2.0` where `globalThis.process.exit()`, `Reflect.get(globalThis, "process")`, and `({}).constructor.constructor("return process")()` all bypassed the validator. The original "skip identifiers in property-access position" rule (added to avoid `{module: x}` false-positives) was a total bypass — `process` was a property name and got skipped. v0.3.0 closes this with a dedicated `checkPropertyAccessEscapes` pass.

  Full security audit at [docs/security/sandbox-audit-2026-06.md](https://github.com/directive-run/directive/blob/main/docs/security/sandbox-audit-2026-06.md) covering security, architecture, agent UX, developer experience, and domain correctness. This release ships the property-access bypass and tool-description allowlist fixes; SSRF + rate-limiting on `/api/run-sandbox` and remaining stability + documentation items ship in 0.3.0.

  **v0.3.0 validator additions:**

  - Rejects `globalThis.process` / `globalThis.fetch` / `globalThis.Buffer` / `globalThis.setTimeout` etc. — any property-access whose `.name` matches a denied identifier.
  - Rejects `.constructor` access on any value — closes the `({}).constructor.constructor("...")()` Function-constructor smuggle.
  - Rejects `Function(...)` call expression (in addition to the existing `new Function(...)` denial).
  - Rejects `globalThis["X"]` bracket access with a string literal — including allowlisted names, since there's no legitimate bracket-access use.
  - Rejects bracket access with a denied-name string literal on any value.
  - Rejects `Reflect.get(globalThis, "X")` / `Reflect.has(globalThis, "X")` / `Object.getOwnPropertyDescriptor(globalThis, "X")` when X is a denied name or `constructor`.
  - Legitimate property keys in object literals (`createSystem({ module: counter })`) and Directive system surface (`system.events.foo`, `system.facts.count`) still permitted.

  **`@directive-run/mcp@0.5.1` (patch):**

  - Tool description for `run_in_sandbox` rewritten with the full 16-package allowlist (was incorrectly documented as `@directive-run/{core,ai,query}` in v0.5.0).
  - Decoding-errors section so the LLM knows how to distinguish validation / bundle / runtime / timeout failure modes.
  - Note about react/vue/svelte/solid/lit imports working but their runtime hooks throwing in Node — directs the LLM to `playground_link` for UI demos.
  - README Playground section updated with the same allowlist.

  Stability and developer-experience gaps surfaced in the audit are tracked for follow-up releases per the audit doc's incident-response priorities.

## 0.1.0

### Minor Changes

- [`4d9ac56`](https://github.com/directive-run/directive/commit/4d9ac568672c898d95da3ac32d7625c9d84cf178) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Ship `run_in_sandbox` — the Innovation lens's "MCP tools return observed behavior, not just code" pick from the v0.4.0 plan's deferred backlog. The 22nd MCP tool executes a Directive snippet server-side and returns a structured transcript (`logs`, `facts`, `errors`, `durationMs`, `timedOut`, `playgroundUrl`) the LLM can hand the user alongside any generated code.

  - **NEW `@directive-run/sandbox@0.1.0`** — focused package providing `runInSandbox({source | files, timeoutMs})`. Three-layer defense: an AST allowlist validator (ts-morph) rejects imports outside `@directive-run/{core,ai,query}` and identifier references to FS / network / eval surfaces (`process`, `require`, `fetch`, `fs`, `child_process`, `eval`, `new Function`, etc.); an esbuild bundler virtualizes the multi-file payload into a single ESM string; a `worker_threads.Worker` with `resourceLimits` (32 MB heap, 16 MB code) executes the bundle with a clamped wall-clock budget ([100ms, 10s], default 5s). Console output is captured to a buffer, `system.facts` is serialized via `$store.toObject()`, and the bundler injects an early-capture immediately after `createSystem(...)` so the post-mortem snapshot survives mid-runner errors (a validation throw inside `await system.settle()` still hands you the init-state facts).
  - **`@directive-run/mcp@0.5.0`** — `run_in_sandbox` tool registered alongside `playground_link`. Same input shapes (`source: string` for already-runnable code, `files: [{path, source}]` for paired output from `generate_module`); response payload includes a `playgroundUrl` built via `buildPlaygroundLink` so the LLM can give the user BOTH the transcript AND a click-through to edit the same snippet in StackBlitz. Tool count 21 → 22.
  - The docs site's `/playground` DevTools panel switches from static-structure parsing (v0.4.0) to a live transcript view powered by an internal `/api/run-sandbox` Next.js route that wraps `runInSandbox`. The Run snippet button hits the route, swaps the panel into "live transcript" mode (Facts / Logs / Events / Constraints / Resolvers tabs), and surfaces runner errors as a persistent banner.

  Sandbox boundary documented in detail in `packages/sandbox/src/validator.ts`. Allowlist is strict by default — we expand based on real failures rather than ship a "mostly safe" surface.
