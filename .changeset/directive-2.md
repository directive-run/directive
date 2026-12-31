---
"@directive-run/core": major
---

Directive 2.0. The engine is rebuilt from a small core, and the optional parts
of a system are now imports you pass to `createSystem`, so an app only carries
the code it uses. The smallest real app measured is about a third smaller than
on 1.x (the exact figure is in the migration guide).

Breaking changes are listed one by one in the migration guide:
https://github.com/directive-run/directive/blob/main/packages/core-next/MIGRATION.md
The codemod makes most of them for you:

```sh
npx @directive-run/cli migrate 2
```

It rewrites your code to the 2.0 imports and leaves a `TODO(directive-2)`
comment wherever it cannot decide safely. Calling a part you did not import is
a compile error that names the import, and a runtime error with the fix.
