/**
 * Generate a compact api-skeleton.md from the website's api-reference.json.
 *
 * This produces a condensed reference of all public exports from
 * @directive-run/core and @directive-run/ai — function names, key type
 * signatures, and brief descriptions. Used by knowledge validation and
 * templates to verify symbol references.
 *
 * Run: tsx scripts/generate-api-skeleton.ts
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { log } from "../../../scripts/lib/log";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** The repository root, from `packages/knowledge/scripts`. */
const REPO_ROOT = join(__dirname, "..", "..", "..");

// Accept path as CLI arg, or check sibling directive-docs repo, or fall back to legacy path
const JSON_PATH = process.argv[2]
  ? join(process.cwd(), process.argv[2])
  : existsSync(
        join(
          __dirname,
          "..",
          "..",
          "..",
          "..",
          "directive-docs",
          "docs",
          "generated",
          "api-reference.json",
        ),
      )
    ? join(
        __dirname,
        "..",
        "..",
        "..",
        "..",
        "directive-docs",
        "docs",
        "generated",
        "api-reference.json",
      )
    : join(
        __dirname,
        "..",
        "..",
        "..",
        "website",
        "docs",
        "generated",
        "api-reference.json",
      );
const OUTPUT = join(__dirname, "..", "api-skeleton.md");

export interface ApiDocEntry {
  name: string;
  kind: string;
  module?: string;
  description?: string;
  signature?: string;
  params?: Array<{ name: string; type: string; description?: string }>;
  returns?: { type: string; description?: string };
  methods?: Array<{
    name: string;
    signature?: string;
    description?: string;
  }>;
}

function main() {
  const PHASE = "Generate API Skeleton";
  log.header(PHASE);

  if (!existsSync(JSON_PATH)) {
    // Never write a placeholder. The old one was five lines and exited zero,
    // so a release built where the sibling docs checkout is absent published a
    // stub in place of the whole API reference, to the knowledge package and
    // to every skill copy inside the plugin. Nothing caught it: the skill-sync
    // check compares those copies against each other, and twelve identical
    // stubs are perfectly in sync.
    //
    // The release generates api-reference.json from its own tree and sets
    // REQUIRE_API_REFERENCE=1, so there a missing file stops the build.
    if (process.env.REQUIRE_API_REFERENCE === "1") {
      throw new Error(
        [
          `[knowledge] api-reference.json not found at ${JSON_PATH}.`,
          "",
          "REQUIRE_API_REFERENCE=1: this build publishes the API skeleton, so it",
          "must be generated from this tree, not kept from a commit.",
          "",
          "release.yml generates the file before it builds, in the step",
          "named Generate api-reference.json from this tree. Locally: build",
          "the website docs, which generate it.",
        ].join("\n"),
      );
    }

    // Everywhere else (CI, a fresh clone) keep the committed api-skeleton.md:
    // it was generated from a tree and reviewed. CI used to download the newest
    // release's api-reference.json instead, which describes the last release,
    // not this tree, and does not exist for a major nobody has released yet.
    if (!existsSync(OUTPUT)) {
      throw new Error(
        `[knowledge] api-reference.json not found at ${JSON_PATH}, and there is no committed api-skeleton.md to keep.`,
      );
    }
    log.item(
      `No api-reference.json at ${JSON_PATH}: kept the committed api-skeleton.md unchanged.`,
    );
    log.done(PHASE);
    return;
  }

  const raw = readFileSync(JSON_PATH, "utf-8");
  const entries: ApiDocEntry[] = JSON.parse(raw);

  log.reads(["docs/generated/api-reference.json"]);
  log.item(`${entries.length} entries`);

  const coreEntries: ApiDocEntry[] = [];
  const aiEntries: ApiDocEntry[] = [];

  for (const entry of entries) {
    const mod = entry.module ?? "";
    if (mod.includes("/ai")) {
      aiEntries.push(entry);
    } else {
      coreEntries.push(entry);
    }
  }

  log.step(
    `Condensing ${coreEntries.length} core + ${aiEntries.length} ai symbols...`,
  );

  const lines: string[] = [
    "# API Skeleton",
    "",
    "> Auto-generated from api-reference.json. Do not edit manually.",
    "> Validated in CI — if this file is stale, run `pnpm --filter @directive-run/knowledge generate`.",
    "",
  ];

  lines.push("## @directive-run/core", "");
  lines.push(...formatEntries(coreEntries));
  lines.push(...undocumented("core", coreEntries));

  lines.push("", "## @directive-run/ai", "");
  lines.push(...formatEntries(aiEntries));
  lines.push(...undocumented("ai", aiEntries));

  const output = `${lines.join("\n")}\n`;
  writeFileSync(OUTPUT, output, "utf-8");

  const size = `${(Buffer.byteLength(output) / 1024).toFixed(0)} KB`;
  log.writes("packages/knowledge/api-skeleton.md", size);

  log.done(PHASE);
}

/**
 * Public exports named in an `export { ... }` block of a built declaration file.
 *
 * Deliberately a second implementation of the same scan the coverage test does,
 * rather than a shared helper. The test's job is to disagree with this file when
 * this file is wrong, and a check that imports the thing it checks agrees with it
 * by construction.
 */
const EXPORT_BLOCK = /export\s*\{([^}]*)\}\s*(?:from\s*['"][^'"]+['"])?\s*;?/g;

function declaredExports(dtsPath: string): string[] {
  if (!existsSync(dtsPath)) {
    return [];
  }
  const source = readFileSync(dtsPath, "utf-8");
  const names = new Set<string>();
  for (const block of source.matchAll(EXPORT_BLOCK)) {
    for (const entry of (block[1] ?? "").split(",")) {
      const spec = entry.trim().replace(/^type\s+/, "");
      if (!spec) {
        continue;
      }
      const aliased = spec.match(/\bas\s+([A-Za-z_$][\w$]*)$/);
      const name = aliased ? (aliased[1] as string) : spec;
      if (/^[A-Za-z_$][\w$]*$/.test(name) && name !== "default") {
        names.add(name);
      }
    }
  }

  return [...names];
}

/**
 * The directory under packages/ of the public package `@directive-run/<key>`.
 *
 * Looked up by name, not assumed: since the 2.0 name swap, packages/core holds
 * the private 1.x copy (`@directive-run/core-v1`) and `@directive-run/core`
 * lives in packages/core-next.
 */
function packageDir(key: "core" | "ai"): string {
  const name = `@directive-run/${key}`;
  const packages = join(REPO_ROOT, "packages");
  for (const dir of readdirSync(packages)) {
    const file = join(packages, dir, "package.json");
    if (!existsSync(file)) {
      continue;
    }
    const pkg = JSON.parse(readFileSync(file, "utf-8"));
    if (pkg.name === name && pkg.private !== true) {
      return dir;
    }
  }
  throw new Error(
    `[knowledge] no public package named ${name} under packages/`,
  );
}

/**
 * Name every export the published reference does not carry yet.
 *
 * `api-reference.json` is fetched from **the newest release that carries the
 * asset**, which at the moment a release is being cut is the release *before*
 * it. So an export added in this release cannot be in it — by construction, on
 * every release that adds one. Before this, that made the coverage test fail on
 * exactly the releases that were doing the most: four types hoisted to fix a
 * declaration-emitter bug took the build down, and the only remedies on offer
 * were hand-editing a generated file (overwritten by the next build) or adding
 * them to a list of things not meant to be documented, which they are.
 *
 * A stub is the honest third option. The name is present, so a reader looking it
 * up finds it and a coverage check passes; the description arrives on the next
 * release, when the reference catches up.
 */
function undocumented(key: "core" | "ai", entries: ApiDocEntry[]): string[] {
  const documented = new Set(entries.map((entry) => entry.name));
  const missing = declaredExports(
    join(REPO_ROOT, "packages", packageDir(key), "dist", "index.d.ts"),
  )
    .filter((name) => !documented.has(name))
    .sort();

  if (missing.length === 0) {
    return [];
  }

  log.item(`${missing.length} export(s) not yet in the published reference`);

  return [
    "",
    "### Not yet in the published reference",
    "",
    "Exported by this build and absent from `api-reference.json`, which is fetched",
    "from the previous release. Descriptions arrive with the next one.",
    "",
    ...missing.map((name) => `- \`${name}\``),
  ];
}

export function formatEntries(entries: ApiDocEntry[]): string[] {
  const lines: string[] = [];

  const grouped: Record<string, ApiDocEntry[]> = {};
  for (const entry of entries) {
    const kind = entry.kind || "other";
    if (!grouped[kind]) {
      grouped[kind] = [];
    }
    grouped[kind].push(entry);
  }

  const kindOrder = [
    "function",
    "class",
    "interface",
    "type",
    "variable",
    "const",
    "enum",
    "other",
  ];

  for (const kind of kindOrder) {
    const group = grouped[kind];
    if (!group || group.length === 0) {
      continue;
    }

    const heading =
      kind === "function"
        ? "Functions"
        : kind === "interface"
          ? "Interfaces"
          : kind === "type"
            ? "Types"
            : kind === "class"
              ? "Classes"
              : kind === "variable" || kind === "const"
                ? "Constants"
                : kind.charAt(0).toUpperCase() + kind.slice(1);

    lines.push(`### ${heading}`, "");

    for (const entry of group) {
      const desc = entry.description
        ? ` — ${entry.description.split("\n")[0]?.trim()}`
        : "";
      lines.push(`- \`${entry.name}\`${desc}`);

      if (entry.signature) {
        const sig = entry.signature.split("\n")[0]?.trim();
        if (sig && sig.length < 120) {
          lines.push(`  \`\`\`ts\n  ${sig}\n  \`\`\``);
        }
      }
    }

    lines.push("");
  }

  return lines;
}

// Only invoke when run as a script — tests import the helpers directly.
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
