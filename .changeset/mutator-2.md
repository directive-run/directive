---
"@directive-run/mutator": major
---

`@directive-run/mutator` now runs on Directive 2.0 and needs `@directive-run/core`
2.0 (peer range `^2.0.0`). Upgrade both together.

What you change: nothing in your mutator code. The fragments you spread into a
module (`eventHandlers`, `constraints`, `resolvers`) use a function `when` and
no resolver batching, so the system they run on needs no extra part.
