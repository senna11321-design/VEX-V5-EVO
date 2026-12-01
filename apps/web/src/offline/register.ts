/**
 * Registers the one service worker (`sw.js`) that makes the app work offline and
 * gives the code page cross-origin isolation on static hosting (ADR 0005).
 */

export type ServiceWorkerOutcome =
  /** Development build: the worker only exists in `vite build` output. */
  | "skipped"
  /** The browser has no service workers (or blocks them, e.g. some private modes). */
  | "unsupported"
  | "registered"
  /** First visit to the code page: the page reloads once so the worker can isolate it. */
  | "reloading"
  | "failed";

export interface ServiceWorkerOptions {
  readonly container: Pick<ServiceWorkerContainer, "register" | "ready" | "controller"> | undefined;
  readonly scriptURL: string;
  /** True for production builds. */
  readonly enabled: boolean;
  /** True when this page needs isolation and does not have it yet (the code page). */
  readonly needsIsolation: boolean;
  readonly reload: () => void;
}

export async function registerServiceWorker(options: ServiceWorkerOptions): Promise<ServiceWorkerOutcome> {
  if (!options.enabled) return "skipped";
  if (options.container === undefined) return "unsupported";
  try {
    await options.container.register(options.scriptURL);
    if (options.needsIsolation && options.container.controller === null) {
      await options.container.ready;
      options.reload();
      return "reloading";
    }
    return "registered";
  } catch {
    // The code page explains when Python is unavailable; other pages still work online.
    return "failed";
  }
}
