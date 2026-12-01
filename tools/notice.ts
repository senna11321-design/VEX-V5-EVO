/**
 * Builds the `NOTICE` file from `package-lock.json`: the project's own notice,
 * the "unofficial" statement, and one line per third-party package with its
 * version and the licence its package.json declares (as recorded in the
 * lockfile). Only the lockfile is read, so the result is the same on every OS
 * no matter which optional platform packages npm installed.
 *
 * Usage: npm run notice          (rewrites NOTICE)
 * `tools/notice.test.ts` fails when a package has no licence or NOTICE is stale.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The part of a lockfile (v2/v3) entry this script uses. */
export interface LockEntry {
  readonly version?: string;
  readonly license?: string;
  readonly dev?: boolean;
  readonly devOptional?: boolean;
  readonly optional?: boolean;
  readonly link?: boolean;
}

export interface Lockfile {
  readonly lockfileVersion: number;
  readonly packages: Readonly<Record<string, LockEntry>>;
}

export interface ThirdPartyPackage {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  /** Only used to build, test or lint the project; never part of the app. */
  readonly devOnly: boolean;
}

export const UNOFFICIAL_STATEMENT = [
  "EVO Simulator is an unofficial project. It is not made by, affiliated with,",
  "sponsored by or endorsed by VEX Robotics or Innovation First, Inc. VEX, V5",
  "and related names are trademarks of their respective owners and are used",
  "only to describe compatibility. No VEX logos, manuals or CAD files are",
  "included.",
].join("\n");

/** Turns `node_modules/a/node_modules/@s/b` into `@s/b`. */
function packageName(path: string): string {
  return path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
}

/**
 * Lists every third-party package in the lockfile, sorted by name then version,
 * with duplicates (the same name and version nested twice) merged.
 * Throws a message naming each package without a licence and how to fix it.
 */
export function thirdPartyPackages(lock: Lockfile): ThirdPartyPackage[] {
  if (lock.lockfileVersion < 2) {
    throw new Error(`package-lock.json has lockfileVersion ${lock.lockfileVersion}; this script needs version 2 or later. Run "npm install" with npm 7 or newer to upgrade it.`);
  }
  const byKey = new Map<string, ThirdPartyPackage>();
  const missing: string[] = [];
  for (const [path, entry] of Object.entries(lock.packages)) {
    // "" is the root project; paths without node_modules/ are our own workspaces; links point at them.
    if (!path.includes("node_modules/") || entry.link === true) continue;
    const name = packageName(path);
    const version = entry.version ?? "unknown";
    if (entry.license === undefined || entry.license.trim() === "") {
      missing.push(`${name}@${version}`);
      continue;
    }
    const devOnly = entry.dev === true;
    const key = `${name}@${version}`;
    const previous = byKey.get(key);
    // A package used by both the app and the tools counts as part of the app.
    byKey.set(key, { name, version, license: entry.license, devOnly: (previous?.devOnly ?? true) && devOnly });
  }
  if (missing.length > 0) {
    throw new Error(
      `These packages declare no licence in package-lock.json: ${missing.join(", ")}. ` +
        "Check each package's repository for its licence. If it has none, do not use it; " +
        "if it has one, ask the maintainers to add a \"license\" field, then run \"npm run notice\".",
    );
  }
  return [...byKey.values()].sort((a, b) => (a.name === b.name ? a.version.localeCompare(b.version) : a.name.localeCompare(b.name)));
}

function table(packages: readonly ThirdPartyPackage[]): string {
  return packages.map((pkg) => `- ${pkg.name}@${pkg.version} — ${pkg.license}`).join("\n");
}

/** Counts packages per licence expression, most common first. */
function summary(packages: readonly ThirdPartyPackage[]): string {
  const counts = new Map<string, number>();
  for (const pkg of packages) counts.set(pkg.license, (counts.get(pkg.license) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([license, count]) => `- ${license}: ${count}`)
    .join("\n");
}

/** The full text of NOTICE (LF line endings, ends with a newline). */
export function buildNotice(lock: Lockfile): string {
  const packages = thirdPartyPackages(lock);
  const runtime = packages.filter((pkg) => !pkg.devOnly);
  const dev = packages.filter((pkg) => pkg.devOnly);
  return `EVO Simulator
Copyright 2026 The EVO Simulator contributors

Licensed under the Apache License, Version 2.0 (see LICENSE).

${UNOFFICIAL_STATEMENT}

Third-party software
====================

This file is generated from package-lock.json by "npm run notice". Do not edit
it by hand. Each line gives the package, its version and the licence its
package.json declares. Full licence texts are in each package's folder under
node_modules after "npm ci", and in the package's source repository.

Notes:
- Pyodide (MPL-2.0) is copied unmodified into the web build under pyodide/.
  Its source is at https://github.com/pyodide/pyodide.
- sharp and the @img/sharp-* packages (Apache-2.0; the libvips binaries are
  LGPL-3.0-or-later) are installed as part of manifold-3d's command-line
  tools. They are native Node.js modules and are not part of the web build.
- OpenCascade.js is not used, so its LGPL obligations do not apply.

Licence summary (all ${packages.length} packages)
${summary(packages)}

Dependencies of the apps (${runtime.length})
---------------------------------
Packages in the dependency tree of apps/web, apps/modeler, packages/core and
platform. Not all of them end up in the browser build.

${table(runtime)}

Development tools only (${dev.length})
---------------------------------
Used to build, test and lint the project. Not distributed with the app.

${table(dev)}
`;
}

export function readLockfile(path: string): Lockfile {
  return JSON.parse(readFileSync(path, "utf8")) as Lockfile;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    writeFileSync("NOTICE", buildNotice(readLockfile("package-lock.json")));
    console.log("NOTICE updated from package-lock.json.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
