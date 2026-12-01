import { describe, expect, it } from "vitest";
import manifest from "../public/manifest.webmanifest?raw";
import template from "../src/offline/sw.js?raw";
import { precacheList, releaseVersion, renderServiceWorker, SERVICE_WORKER_FILE, type BuiltFile } from "../src/offline/precache.js";
import { registerServiceWorker } from "../src/offline/register.js";

const SCOPE = "https://example.test/app/";

const built: BuiltFile[] = [
  { fileName: "index.html", content: "<html></html>" },
  { fileName: "assets/index-abc.js", content: "console.log(1)" },
  { fileName: "assets/index-abc.js.map", content: "{}" },
  { fileName: "assets/manifold-def.wasm", content: new Uint8Array([0, 97, 115, 109]) },
  { fileName: "pyodide/pyodide.asm.wasm", content: new Uint8Array([1, 2, 3]) },
  { fileName: "manifest.webmanifest", content: manifest },
];

describe("service worker build", () => {
  it("precaches the app shell but not Pyodide, source maps or the worker itself", () => {
    expect(precacheList([...built, { fileName: SERVICE_WORKER_FILE, content: "" }])).toEqual([
      "./",
      "assets/index-abc.js",
      "assets/manifold-def.wasm",
      "manifest.webmanifest",
    ]);
  });

  it("changes the version when any file changes, Pyodide included, and not when the order changes", () => {
    const base = releaseVersion(built);
    expect(base).toMatch(/^[0-9a-f]{8}$/);
    expect(releaseVersion([...built].reverse())).toBe(base);
    const newPyodide = built.map((file) => (file.fileName.startsWith("pyodide/") ? { ...file, content: new Uint8Array([1, 2, 4]) } : file));
    expect(releaseVersion(newPyodide)).not.toBe(base);
  });

  it("fills the template, and explains how to fix a template that lost its slots", () => {
    const rendered = renderServiceWorker(template, built);
    expect(rendered).toContain(`const VERSION = "${releaseVersion(built)}";`);
    expect(rendered).toContain('const PRECACHE = ["./","assets/index-abc.js"');
    expect(() => renderServiceWorker("const VERSION = 1;", built)).toThrow(/EVO_VERSION.*build fills them in/);
  });

  it("ships a web app manifest that keeps the app inside its own folder", () => {
    const parsed = JSON.parse(manifest) as Record<string, unknown>;
    expect(parsed).toMatchObject({ name: "EVO Simulator", start_url: "./", scope: "./", display: "standalone" });
    expect(String(parsed.description)).toMatch(/Unofficial/);
  });
});

// ---- A small fake of the service worker globals, enough to run sw.js in Node. ----

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
  cache: string;
}

const request = (url: string, mode = "cors", method = "GET"): FakeRequest => ({ url, mode, method, cache: "default" });
const keyOf = (input: FakeRequest | string) => (typeof input === "string" ? input : input.url);
const withoutSearch = (url: string) => url.split("?")[0] ?? url;

class FakeCache {
  readonly entries = new Map<string, Response>();
  constructor(private readonly network: (input: FakeRequest | string) => Promise<Response>) {}
  async add(input: string): Promise<void> {
    const response = await this.network(input);
    if (!response.ok) throw new TypeError(`Failed to cache ${input}`);
    this.entries.set(input, response);
  }
  async put(input: FakeRequest | string, response: Response): Promise<void> {
    this.entries.set(keyOf(input), response);
  }
}

function serviceWorkerHarness(rendered: string) {
  const files = new Map<string, string>([
    [SCOPE, "<html>start</html>"],
    [`${SCOPE}assets/index-abc.js`, "console.log(1)"],
    [`${SCOPE}assets/manifold-def.wasm`, "wasm"],
    [`${SCOPE}manifest.webmanifest`, manifest],
    [`${SCOPE}pyodide/pyodide.asm.wasm`, "python"],
    ["https://cdn.example.org/lib.js", "remote"],
  ]);
  let online = true;
  const fetched: string[] = [];
  const network = async (input: FakeRequest | string) => {
    const url = keyOf(input);
    fetched.push(url);
    if (!online) throw new TypeError("Failed to fetch");
    const body = files.get(url);
    return body === undefined ? new Response("missing", { status: 404 }) : new Response(body, { status: 200 });
  };
  const stores = new Map<string, FakeCache>();
  const caches = {
    async open(name: string) {
      const existing = stores.get(name);
      if (existing !== undefined) return existing;
      const created = new FakeCache(network);
      stores.set(name, created);
      return created;
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
    async match(input: FakeRequest | string, options?: { ignoreSearch?: boolean }) {
      const wanted = options?.ignoreSearch === true ? withoutSearch(keyOf(input)) : keyOf(input);
      for (const store of stores.values()) {
        for (const [key, response] of store.entries) {
          if ((options?.ignoreSearch === true ? withoutSearch(key) : key) === wanted) return response.clone();
        }
      }
      return undefined;
    },
  };
  const listeners = new Map<string, (event: unknown) => void>();
  const self = {
    location: new URL(SCOPE),
    registration: { scope: SCOPE },
    clients: { claim: async () => undefined },
    skipWaiting: async () => undefined,
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
  };
  new Function("self", "caches", "fetch", rendered)(self, caches, network);

  async function lifecycle(type: "install" | "activate"): Promise<void> {
    const waits: Promise<unknown>[] = [];
    listeners.get(type)?.({ waitUntil: (promise: Promise<unknown>) => waits.push(promise) });
    await Promise.all(waits);
  }
  async function fetchThrough(req: FakeRequest): Promise<Response | undefined> {
    let responded: Promise<Response> | undefined;
    listeners.get("fetch")?.({ request: req, respondWith: (promise: Promise<Response>) => (responded = promise) });
    return responded === undefined ? undefined : await responded;
  }
  return {
    stores,
    fetched,
    lifecycle,
    fetchThrough,
    goOffline: () => (online = false),
    removeFile: (url: string) => files.delete(url),
  };
}

const rendered = renderServiceWorker(template, built);
const version = releaseVersion(built);

describe("service worker behaviour", () => {
  it("caches the app shell at install and keeps installing when one file fails", async () => {
    const sw = serviceWorkerHarness(rendered);
    sw.removeFile(`${SCOPE}assets/manifold-def.wasm`);
    await sw.lifecycle("install");
    const cache = sw.stores.get(`evo-${version}`);
    expect([...(cache?.entries.keys() ?? [])].sort()).toEqual([SCOPE, `${SCOPE}assets/index-abc.js`, `${SCOPE}manifest.webmanifest`]);
    expect(sw.fetched).not.toContain(`${SCOPE}pyodide/pyodide.asm.wasm`);
  });

  it("adds the cross-origin isolation headers to same-origin responses only", async () => {
    const sw = serviceWorkerHarness(rendered);
    const local = await sw.fetchThrough(request(`${SCOPE}assets/index-abc.js`));
    expect(local?.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
    expect(local?.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    const remote = await sw.fetchThrough(request("https://cdn.example.org/lib.js"));
    expect(remote?.headers.get("Cross-Origin-Embedder-Policy")).toBeNull();
    expect(await remote?.text()).toBe("remote");
  });

  it("works offline: the start page, its hash routes and files used once are served from the cache", async () => {
    const sw = serviceWorkerHarness(rendered);
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    // The code page loads Pyodide once while online.
    await sw.fetchThrough(request(`${SCOPE}pyodide/pyodide.asm.wasm`));
    await new Promise((resolve) => setTimeout(resolve, 0));
    sw.goOffline();

    const start = await sw.fetchThrough(request(`${SCOPE}?source=pwa`, "navigate"));
    expect(start?.status).toBe(200);
    expect(await start?.text()).toBe("<html>start</html>");
    expect(start?.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");

    const viaIndex = await sw.fetchThrough(request(`${SCOPE}index.html`, "navigate"));
    expect(await viaIndex?.text()).toBe("<html>start</html>");

    const python = await sw.fetchThrough(request(`${SCOPE}pyodide/pyodide.asm.wasm`));
    expect(await python?.text()).toBe("python");
  });

  it("says how to fix it when an unsaved page is opened offline", async () => {
    const sw = serviceWorkerHarness(rendered);
    await sw.lifecycle("install");
    sw.goOffline();
    const modeler = await sw.fetchThrough(request(`${SCOPE}modeler/`, "navigate"));
    expect(modeler?.status).toBe(503);
    expect(await modeler?.text()).toMatch(/offline.*Connect to the internet and reload/);
  });

  it("gets pages from the network first while online, so a new release shows at once", async () => {
    const sw = serviceWorkerHarness(rendered);
    await sw.lifecycle("install");
    sw.fetched.length = 0;
    await sw.fetchThrough(request(SCOPE, "navigate"));
    expect(sw.fetched).toEqual([SCOPE]);
  });

  it("deletes caches from older releases but leaves caches it does not own", async () => {
    const sw = serviceWorkerHarness(rendered);
    sw.stores.set("evo-00000000", new FakeCache(async () => new Response("")));
    sw.stores.set("someone-else", new FakeCache(async () => new Response("")));
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    expect([...sw.stores.keys()].sort()).toEqual([`evo-${version}`, "someone-else"]);
  });
});

describe("service worker registration", () => {
  function container(controller: object | null, fail = false) {
    const registered: string[] = [];
    return {
      registered,
      value: {
        controller,
        ready: Promise.resolve({}),
        register: async (url: string) => {
          if (fail) throw new Error("blocked");
          registered.push(url);
          return {};
        },
      } as unknown as Pick<ServiceWorkerContainer, "register" | "ready" | "controller">,
    };
  }

  it("does nothing in development builds", async () => {
    const fake = container(null);
    expect(await registerServiceWorker({ container: fake.value, scriptURL: "/sw.js", enabled: false, needsIsolation: true, reload: () => undefined })).toBe("skipped");
    expect(fake.registered).toEqual([]);
  });

  it("reloads the code page once on its first visit so it becomes isolated", async () => {
    const fake = container(null);
    let reloads = 0;
    const outcome = await registerServiceWorker({ container: fake.value, scriptURL: "/app/sw.js", enabled: true, needsIsolation: true, reload: () => (reloads += 1) });
    expect(outcome).toBe("reloading");
    expect(fake.registered).toEqual(["/app/sw.js"]);
    expect(reloads).toBe(1);
  });

  it("does not reload other pages or a page the worker already controls", async () => {
    let reloads = 0;
    const reload = () => (reloads += 1);
    expect(await registerServiceWorker({ container: container(null).value, scriptURL: "/sw.js", enabled: true, needsIsolation: false, reload })).toBe("registered");
    expect(await registerServiceWorker({ container: container({}).value, scriptURL: "/sw.js", enabled: true, needsIsolation: true, reload })).toBe("registered");
    expect(reloads).toBe(0);
  });

  it("reports browsers without service workers or that block them", async () => {
    const reload = () => undefined;
    expect(await registerServiceWorker({ container: undefined, scriptURL: "/sw.js", enabled: true, needsIsolation: true, reload })).toBe("unsupported");
    expect(await registerServiceWorker({ container: container(null, true).value, scriptURL: "/sw.js", enabled: true, needsIsolation: true, reload })).toBe("failed");
  });
});
