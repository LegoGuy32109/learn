// @ts-check
// Pure routing decisions for the service worker. No `self`, `caches` or `fetch` here, so every
// decision the worker makes can be unit-tested under Bun without a browser. sw.js itself needs
// the webworker lib and is type-checked separately (see tsconfig.worker.json).

/**
 * @typedef {"network-only"|"navigate"|"shell"|"library"|"pass-through"} RouteKind
 * - network-only: never touches the cache. Every mutation, and every `/api/` path.
 * - navigate: a page load. Network first, then the cached lesson-free shell.
 * - shell: a precached static asset. Served from the versioned cache.
 * - library: the reader for notes. Served from its own cache, which outlives the shell's.
 * - pass-through: anything else goes straight to the network and is never stored.
 */

const CACHE_PREFIX = "learn-shell-";

/** The library that reads and draws notes. Its version is in its name, so its bytes never change. */
export const TUNE_READER = "/vendor/abcjs-6.7.3.js";
/** The cache of that library. A new version of the application keeps it. */
export const LIBRARY_CACHE = "learn-library";

/**
 * Decide how the worker handles one request.
 * @param {{ pathname: string, method: string, mode: string }} request
 * @param {ReadonlySet<string>} precache  Every path in the current build's precache list
 * @returns {RouteKind}
 */
export function classifyRequest({ pathname, method, mode }, precache) {
  if (method !== "GET") return "network-only";
  if (pathname.startsWith("/api/")) return "network-only";
  if (mode === "navigate") return "navigate";
  if (precache.has(pathname)) return "shell";
  if (pathname === TUNE_READER) return "library";
  return "pass-through";
}

/**
 * The cache that holds one build's shell.
 * @param {string} hash
 */
export function cacheName(hash) {
  return `${CACHE_PREFIX}${hash}`;
}

/**
 * Caches an activating worker deletes: every shell cache except its own. Caches that are not
 * shell caches are left alone.
 * @param {string[]} names  Every cache name in the origin
 * @param {string} current  This worker's cache name
 * @returns {string[]}
 */
export function staleCaches(names, current) {
  return names.filter(
    (name) => name.startsWith(CACHE_PREFIX) && name !== current,
  );
}
