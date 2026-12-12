/**
 * Prove the port changed nothing a test asserts, and that nothing on disk
 * was edited after the port wrote it. See lib/check.ts for the full list.
 * Then the same for v2/tests, the ports run through the 2.0 codemod
 * (lib/v2-tests.ts): every port's tests and assertions kept, and the
 * committed files equal a fresh gen:v2.
 *
 * Usage: pnpm --filter @directive-run/conformance check:expects
 */

import { check } from "../lib/check.js";
import { defaultRepoRoot } from "../lib/core-entries.js";
import { checkV2 } from "../lib/v2-tests.js";

const ported = check(defaultRepoRoot);
const v2 = await checkV2(defaultRepoRoot);
const result = {
  failures: [...ported.failures, ...v2.failures],
  files: ported.files + v2.files,
  assertions: ported.assertions,
};
for (const failure of result.failures) {
  console.error(`✗ ${failure}`);
}
if (result.failures.length > 0) {
  console.error(
    `\n[check-expects] ${result.failures.length} problem(s) across ${result.files} files`,
  );
  process.exit(1);
}
console.log(
  `[check-expects] ${ported.files} files, ${ported.assertions} assertions: identical to a fresh port`,
);
console.log(
  `[check-expects] ${v2.files} v2/tests files, ${v2.assertions} assertions: every port's tests and assertions kept, identical to a fresh gen:v2`,
);
