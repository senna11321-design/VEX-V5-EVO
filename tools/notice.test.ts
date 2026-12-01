import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildNotice, readLockfile, thirdPartyPackages, UNOFFICIAL_STATEMENT, type Lockfile } from "./notice.js";

const root = new URL("../", import.meta.url);
const lock = readLockfile(fileURLToPath(new URL("package-lock.json", root)));
const read = (name: string) => readFileSync(new URL(name, root), "utf8").replace(/\r\n/g, "\n");

describe("third-party licences", () => {
  it("every package in package-lock.json declares a licence", () => {
    // Throws with the list of packages that have none.
    const packages = thirdPartyPackages(lock);
    expect(packages.length).toBeGreaterThan(0);
  });

  it("NOTICE is up to date with package-lock.json (run \"npm run notice\" if this fails)", () => {
    expect(read("NOTICE")).toBe(buildNotice(lock));
  });

  it("NOTICE and README say the project is unofficial", () => {
    expect(read("NOTICE")).toContain(UNOFFICIAL_STATEMENT);
    const readme = read("README.md").replace(/\n> ?/g, "\n").replace(/\s+/g, " ");
    expect(readme).toContain("not made by, affiliated with, sponsored by or endorsed by VEX Robotics or Innovation First, Inc.");
  });

  it("names the packages that have no licence and says how to fix it", () => {
    const broken: Lockfile = {
      lockfileVersion: 3,
      packages: {
        "": { version: "1.0.0" },
        "packages/core": { version: "0.1.0" },
        "node_modules/@evo/core": { link: true },
        "node_modules/good": { version: "1.0.0", license: "MIT" },
        "node_modules/bad": { version: "2.0.0" },
        "node_modules/good/node_modules/@scope/blank": { version: "3.0.0", license: " " },
      },
    };
    expect(() => thirdPartyPackages(broken)).toThrow(/bad@2\.0\.0, @scope\/blank@3\.0\.0.*npm run notice/);
  });

  it("skips the project and its workspaces, merges duplicates and separates development tools", () => {
    const sample: Lockfile = {
      lockfileVersion: 3,
      packages: {
        "": { version: "1.0.0" },
        "apps/web": { version: "0.1.0" },
        "node_modules/@evo/web": { link: true },
        "node_modules/b": { version: "1.0.0", license: "ISC", dev: true },
        "node_modules/a": { version: "2.0.0", license: "MIT" },
        "node_modules/c/node_modules/a": { version: "2.0.0", license: "MIT", dev: true },
      },
    };
    expect(thirdPartyPackages(sample)).toEqual([
      { name: "a", version: "2.0.0", license: "MIT", devOnly: false },
      { name: "b", version: "1.0.0", license: "ISC", devOnly: true },
    ]);
    const notice = buildNotice(sample);
    expect(notice).toContain("Dependencies of the apps (1)");
    expect(notice).toContain("- a@2.0.0 — MIT");
    expect(notice).toContain("Development tools only (1)");
  });

  it("rejects an old lockfile format with a fix", () => {
    expect(() => thirdPartyPackages({ lockfileVersion: 1, packages: {} })).toThrow(/npm 7 or newer/);
  });
});
