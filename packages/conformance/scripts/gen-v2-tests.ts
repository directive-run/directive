/**
 * Write v2/tests/** and v2/codemodTodo.json: the ported 1.35 tests run
 * through `directive migrate 2` (lib/v2-tests.ts). Commit the result;
 * check-expects fails when the committed files differ from a fresh run.
 *
 * Usage: pnpm --filter @directive-run/conformance gen:v2
 */

import { join } from "node:path";
import { defaultRepoRoot } from "../lib/core-entries.js";
import { TODO_FILE, V2_TESTS, generateV2, writeV2 } from "../lib/v2-tests.js";

const gen = await generateV2(defaultRepoRoot);
writeV2(join(defaultRepoRoot, "packages/conformance"), gen);
console.log(
  `[gen:v2] wrote ${gen.files.size} files to ${V2_TESTS} and ${TODO_FILE} (${gen.todo.total} TODOs in ${Object.keys(gen.todo.files).length} files)`,
);
