/**
 * Build-time helpers that turn `sw.js` into the released service worker.
 * Used by `vite.config.ts` (Node) and the tests; no browser or Node APIs here.
 */

/** File name of the built service worker, relative to the app's base URL. */
export const SERVICE_WORKER_FILE = "sw.js";

/** A file in the build output: its path relative to the base URL and its bytes or text. */
export interface BuiltFile {
  readonly fileName: string;
  readonly content: string | Uint8Array;
}

/**
 * Files cached at install. Pyodide (about 13 MB) is left out so installing the
 * worker stays quick on every page; it is cached the first time the code page
 * loads it. Source maps and the worker itself are never cached.
 */
export function precacheList(files: readonly BuiltFile[]): string[] {
  const names = files
    .map((file) => file.fileName)
    .filter((name) => !name.startsWith("pyodide/") && !name.endsWith(".map") && name !== SERVICE_WORKER_FILE && name !== "index.html");
  return ["./", ...[...new Set(names)].sort()];
}

/**
 * Release version: FNV-1a (32-bit) over every file's name and content, as 8 hex
 * digits. Any change to any file, Pyodide included, gives a new version, a new
 * cache, and a byte-different `sw.js`, which is how browsers detect an update.
 */
export function releaseVersion(files: readonly BuiltFile[]): string {
  // FNV-1a offset basis and prime (32-bit), from the FNV specification
  // (http://www.isthe.com/chongo/tech/comp/fnv/). Not physical values.
  let hash = 0x811c9dc5;
  const mix = (byte: number) => {
    hash ^= byte & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  const encoder = new TextEncoder();
  for (const file of [...files].sort((a, b) => a.fileName.localeCompare(b.fileName))) {
    for (const byte of encoder.encode(`${file.fileName}\0`)) mix(byte);
    const bytes = typeof file.content === "string" ? encoder.encode(file.content) : file.content;
    for (const byte of bytes) mix(byte);
  }
  return hash.toString(16).padStart(8, "0");
}

const VERSION_SLOT = /\/\* EVO_VERSION \*\/ "dev"/;
const PRECACHE_SLOT = /\/\* EVO_PRECACHE \*\/ \[\]/;

/** Fills the template's VERSION and PRECACHE slots. Throws if the template has lost them. */
export function renderServiceWorker(template: string, files: readonly BuiltFile[]): string {
  if (!VERSION_SLOT.test(template) || !PRECACHE_SLOT.test(template)) {
    throw new Error('src/offline/sw.js must keep the lines `/* EVO_VERSION */ "dev"` and `/* EVO_PRECACHE */ []`; the build fills them in.');
  }
  return template
    .replace(VERSION_SLOT, JSON.stringify(releaseVersion(files)))
    .replace(PRECACHE_SLOT, JSON.stringify(precacheList(files)));
}
