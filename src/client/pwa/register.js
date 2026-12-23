// @ts-check
// Registers the service worker and takes a new build when one is ready. A page that nobody has touched
// since it loaded takes it at once, so refreshing or opening the application again brings the newest
// version. Otherwise a small "Update ready" waits for the learner. It never appears over an unanswered
// Question: the app tells this module when it is a good moment through `canInterrupt`, and calls
// `notifyRender` after every render so a held update surfaces at the next good moment.

/** Between two looks for a new build when the application comes back into view. */
const LOOK_MS = 60_000;
/** A page that took a build by itself does not do so again this soon, so two servers cannot make it loop. */
const AGAIN_MS = 60_000;
const TAKEN_KEY = "learn-update-taken";

/**
 * @typedef {object} Pwa
 * @property {() => void} notifyRender  Call after each render; shows a held update when allowed.
 */

/** Whether this tab took a build by itself just now; if not, note that it does. */
function takenJustNow() {
  try {
    const last = Number(sessionStorage.getItem(TAKEN_KEY));
    if (Date.now() - last < AGAIN_MS) return true;
    sessionStorage.setItem(TAKEN_KEY, String(Date.now()));
    return false;
  } catch {
    // Without storage nothing stops a loop, so the learner decides.
    return true;
  }
}

/**
 * @param {{ canInterrupt: () => boolean }} options
 * @returns {Pwa}
 */
export function installPwa({ canInterrupt }) {
  /** @type {ServiceWorkerRegistration|null} */
  let registration = null;
  let ready = false;
  let shown = false;
  let taking = false;
  let touched = false;
  for (const name of ["pointerdown", "keydown"]) {
    addEventListener(name, () => (touched = true), {
      capture: true,
      once: true,
    });
  }

  /** Start the build that waits now, which can be newer than the one that was announced. */
  function take() {
    taking = true;
    if (registration?.waiting) registration.waiting.postMessage("SKIP_WAITING");
    // Another tab started it already.
    else location.reload();
  }

  function offer() {
    if (!ready || shown || taking || !canInterrupt()) return;
    if (!touched && !takenJustNow()) return take();
    shown = true;
    const notice = document.createElement("div");
    notice.className = "update";
    notice.setAttribute("role", "status");
    notice.innerHTML =
      '<span>Update ready</span><button type="button">Reload</button>';
    const button = /** @type {HTMLButtonElement} */ (
      notice.querySelector("button")
    );
    button.addEventListener("click", () => {
      button.disabled = true;
      take();
    });
    document.body.append(notice);
  }

  /** @param {ServiceWorker|null} worker */
  function track(worker) {
    if (!worker) return;
    worker.addEventListener("statechange", () => {
      // "installed" with a controller already in place means an update, not the first install.
      if (worker.state === "installed" && navigator.serviceWorker.controller) {
        ready = true;
        offer();
      }
    });
  }

  async function register() {
    if (!("serviceWorker" in navigator)) return;
    try {
      let reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (reloaded || !(shown || taking)) return;
        reloaded = true;
        location.reload();
      });
      const found = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        type: "module",
      });
      registration = found;
      if (found.waiting && navigator.serviceWorker.controller) {
        ready = true;
        offer();
      }
      track(found.installing);
      found.addEventListener("updatefound", () => track(found.installing));
      // An installed application is mostly brought back and not loaded again, and only a load looks.
      let looked = Date.now();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") return;
        if (Date.now() - looked < LOOK_MS) return;
        looked = Date.now();
        found.update().catch(() => {});
      });
    } catch {
      // The app works online without a worker. Offline launch is an enhancement, not a requirement.
    }
  }

  register();
  return { notifyRender: offer };
}
