// The version a release script packs or checks, and what derives from it
// (RELEASING.md, "alpha.0 as a tarball" and "beta.0 as a tarball").
//
// Every script here takes `--version <semver>`. Left out, it is the default
// the script was written for (2.0.0-alpha.0 for core), so alpha.0 packs
// byte for byte as before. The prerelease id ("alpha", "beta", ...) gives
// the wording; the tarball name and the release tag follow npm's and
// changesets' forms for the package name.

/** Reads `--name <value>` from argv, or undefined. */
export const option = (args, name) => {
  const index = args.indexOf(name);

  return index === -1 ? undefined : args[index + 1];
};

/** Argv without the options that take a value (and their values). */
export const positionals = (args, valued) =>
  args.filter(
    (arg, i) => !arg.startsWith("--") && !valued.includes(args[i - 1]),
  );

const SEMVER =
  /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+)(?:\.([0-9A-Za-z.-]+))?)?$/;

/**
 * The release a script works on: `--version` from argv, else `fallback`.
 * Exits 2 on a malformed version or one outside `major`.
 */
export const releaseOf = (args, { name, fallback, major = 2 }) => {
  const version = option(args, "--version") ?? fallback;
  const match = SEMVER.exec(version ?? "");
  if (!match) {
    console.error(`--version: not a semver version: ${version}`);
    process.exit(2);
  }
  if (Number(match[1]) !== major) {
    console.error(
      `--version ${version}: this script packs ${name} ${major}.x only`,
    );
    process.exit(2);
  }

  return {
    name,
    version,
    // "alpha", "beta", "rc"; "release" for a version with no prerelease.
    stage: match[4] ?? "release",
    // "2.0", for wording such as "Directive 2.0 beta".
    line: `${match[1]}.${match[2]}`,
    tarball: `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`,
    tag: `${name}@${version}`,
  };
};
