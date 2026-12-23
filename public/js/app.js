// @ts-check
// Boot module: seeds the inlined lesson, builds the shelf from the server and this device, picks the
// surface from the URL and routes between surface entries. One learner session exists at a time,
// for the Lesson Revision the opened Lesson is pinned to.
//
// The overview and the learning shell share the stable URL `/learn/<lesson-id>`, so the URL alone
// cannot name the surface. Every history entry therefore records its surface in `history.state`,
// which survives reload and comes back with browser Back and Forward. Boot and `popstate` restore
// the surface from that record and the flows from the saved checkpoints; the URL and the surface
// on screen never disagree.
import { createSession } from "../../src/client/learning/session.js";
import { field } from "../../src/shared/json.js";
import { localRepository } from "../../src/client/storage/repository.js";
import {
  buildShelf,
  discardTo,
  pinOnOpen,
} from "../../src/client/library/shelf-model.js";
import { fetchRevision, fetchShelf } from "../../src/client/library/remote.js";
import { installPwa } from "../../src/client/pwa/register.js";
import { canInterrupt } from "../../src/client/pwa/update-policy.js";
import { createSyncClient } from "../../src/client/sync/client.js";
import { createTransport } from "../../src/client/sync/transport.js";
import {
  mountSyncStatus,
  withDraftPreserved,
} from "../../src/client/sync/status.js";
import { renderLessonPrompt, renderShelf } from "./shelf.js";
import { renderOverview } from "./overview.js";
import { renderLearning } from "./learn.js";
import { renderDrill } from "./drill.js";
import { renderSettings } from "./settings.js";

/** @typedef {import("../../src/client/library/shelf-model.js").ShelfEntry} ShelfEntry */
/** @typedef {import("../../src/client/library/shelf-model.js").RemoteLesson} RemoteLesson */
/** Every surface the shell can show. The settings surface, like the prompt, has no lesson. @typedef {"shelf"|"overview"|"learn"|"drill"|"prompt"|"settings"} Surface */

/** The values the server inlined into this page. */
const page =
  /** @type {typeof globalThis & import("./globals.d.ts").PageGlobals} */ (
    globalThis
  );

/** @type {{ signedIn: boolean, displayName: string | null, message?: string }} */
let account = page.__SESSION__ ?? { signedIn: false, displayName: null };
const root = /** @type {HTMLElement} */ (document.querySelector("#app"));

/**
 * Background sync for the signed-in account. Every event is stored and queued locally first; a cycle
 * runs only after a render (`kick`), when the network returns, or on the retry timer. The compact
 * state shows in the shell outside the surface root.
 */
const sync = createSyncClient({
  repository: localRepository,
  transport: createTransport(),
  onStatus: mountSyncStatus(document.querySelector("#sync-status"), {
    onDiscard: adoptRemoteEpoch,
  }),
});
sync.setEnabled(account.signedIn);
globalThis.addEventListener("online", () => sync.wake());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") sync.wake();
});

const state = {
  /** @type {Surface} */
  surface: "shelf",
  /** @type {ShelfEntry[]} */
  shelf: [],
  /** The server's list from the last successful fetch, or null for a guest or an unreachable server. @type {RemoteLesson[]|null} */
  remote: null,
  /** How the last server fetch went, for the shelf's status line. @type {"guest"|"ok"|"offline"|"failed"} */
  remoteStatus: "guest",
  /** @type {string|null} */
  notice: null,
  /** @type {ShelfEntry|null} */
  entry: null,
  /** @type {import("../../src/client/learning/session.js").Session|null} */
  session: null,
  /** The overview is asking the learner to confirm a discard. */
  confirmingDiscard: false,
  /** Why a learning URL could not open: the lesson is not on this device and the viewer cannot fetch it. @type {string|null} */
  promptReason: null,
};

/** Read this device and rebuild the shelf entries around the last server answer. */
async function rebuildShelf() {
  const [cached, streams, learningEvents] = await Promise.all([
    localRepository.revisions(),
    localRepository.streams(),
    localRepository.events("learning_events"),
  ]);
  state.shelf = buildShelf({
    cached,
    remote: state.remote,
    streams,
    learningEvents,
  });
  if (state.entry) {
    state.entry =
      state.shelf.find((entry) => entry.lessonId === state.entry?.lessonId) ??
      state.entry;
  }
}

/** Ask the server for the account's lessons, then rebuild. A guest or an unreachable server keeps this device's view. */
async function loadShelf() {
  if (!nav.account.signedIn) {
    state.remote = null;
    state.remoteStatus = "guest";
  } else {
    const fetched = await fetchShelf();
    if (fetched.ok) {
      state.remote = fetched.value.lessons;
      state.remoteStatus = "ok";
    } else if (fetched.status === 401) {
      nav.account = { signedIn: false, displayName: null };
      state.remote = null;
      state.remoteStatus = "guest";
    } else {
      state.remoteStatus = fetched.status === 0 ? "offline" : "failed";
    }
  }
  await rebuildShelf();
}

/**
 * Make sure the entry's pinned revision is on this device, fetching it from the server if it is not.
 * @param {ShelfEntry} entry
 * @returns {Promise<string|null>}  A message when the revision could not be loaded
 */
async function ensureCached(entry) {
  if (entry.lesson) return null;
  const known = await localRepository.lesson(entry.revisionId);
  if (known) {
    entry.lesson = known;
    return null;
  }
  const fetched = await fetchRevision(entry.lessonId, entry.revisionId);
  if (!fetched.ok) {
    return fetched.status === 0
      ? "This lesson is not on this device yet. Connect to load it."
      : `Could not load this lesson. ${fetched.message}`;
  }
  await localRepository.seed(fetched.value);
  entry.lesson = fetched.value;
  return null;
}

/**
 * Open one Lesson: cache its pinned revision, pin the stream, and load its learner session.
 * @param {ShelfEntry} entry
 * @returns {Promise<string|null>}  A message when the Lesson could not be opened
 */
async function openEntry(entry) {
  const failure = await ensureCached(entry);
  if (failure) return failure;
  const streams = await localRepository.streams();
  const stream = pinOnOpen(
    streams.find((candidate) => candidate.id === entry.lessonId),
    entry,
  );
  await localRepository.saveStream(stream);
  // ensureCached answered no failure, so the revision is on the entry.
  if (!entry.lesson) return "Could not load this lesson.";
  const session = createSession(entry.lesson, stream, {
    onEvidence: () => sync.kick(),
  });
  await session.load();
  state.entry = entry;
  state.session = session;
  state.confirmingDiscard = false;
  sync.attach(
    {
      lessonId: entry.lessonId,
      lessonRevisionId: entry.revisionId,
      epoch: stream.epoch,
    },
    mergeRemoteEvidence,
  );
  return null;
}

/** Remote events were stored on this device: replay the reducers and redraw, keeping any typed draft. */
async function mergeRemoteEvidence() {
  const session = state.session;
  if (!session) return;
  await session.reload();
  if (state.surface === "shelf" || state.surface === "prompt") return render();
  await withDraftPreserved(() => render());
}

/**
 * The learner chose to follow the newer epoch the server reported: another device discarded this
 * progress. The local stream moves only here, then the lesson reopens from Not started.
 */
async function adoptRemoteEpoch() {
  const stream = await sync.adoptRemoteEpoch();
  if (!stream) return;
  location.assign(`/learn/${encodeURIComponent(stream.id)}`);
}

/** The navigation surface every page renders against. @typedef {typeof nav} Nav */
const nav = {
  /** The signed-in account as the server rendered it; sign-in and sign-out replace it. */
  get account() {
    return account;
  },
  set account(value) {
    account = value;
    sync.setEnabled(value.signedIn);
    if (value.signedIn) sync.kick();
  },
  get lessonPath() {
    return `/learn/${state.entry?.lessonId ?? ""}`;
  },
  get drillPath() {
    return `${nav.lessonPath}/drill`;
  },
  get entry() {
    return state.entry;
  },
  get shelf() {
    return state.shelf;
  },
  get remoteStatus() {
    return state.remoteStatus;
  },
  get notice() {
    return state.notice;
  },
  get confirmingDiscard() {
    return state.confirmingDiscard;
  },
  set confirmingDiscard(value) {
    state.confirmingDiscard = value;
  },
  get promptReason() {
    return state.promptReason;
  },
  /**
   * Switch surface and keep the history entry in step. A path pushes a new entry, or with `replace`
   * rewrites the current one; without a path the URL stays and only the entry's surface changes.
   * Either way the entry records the surface on screen, so a reload brings that surface back.
   * @param {Surface} surface
   * @param {string} [path]
   * @param {{ replace?: boolean }} [options]
   */
  async show(surface, path, { replace = false } = {}) {
    state.surface = surface;
    if (state.session) {
      state.session.surface =
        surface === "prompt" || surface === "settings" ? "shelf" : surface;
    }
    if (surface === "shelf" || surface === "settings") {
      state.session = null;
      sync.attach(null);
    }
    if (path !== undefined && !replace) {
      history.pushState({ surface }, "", path);
    } else history.replaceState({ surface }, "", path ?? location.pathname);
    await render();
  },
  async refresh() {
    await render();
  },
  /** Re-read the server and this device, then show the shelf again. */
  async reloadShelf() {
    state.notice = null;
    await loadShelf();
    await render();
  },
  /**
   * Open a Lesson from the shelf or a prompt.
   * @param {string} lessonId
   */
  async open(lessonId) {
    const entry = state.shelf.find(
      (candidate) => candidate.lessonId === lessonId,
    );
    if (!entry) {
      if (state.surface !== "prompt") return;
      state.promptReason = nav.account.signedIn
        ? "This lesson is not on your shelf."
        : "This lesson is not on this device yet.";
      return render();
    }
    const failure = await openEntry(entry);
    if (failure) {
      state.notice = failure;
      return render();
    }
    await nav.show("overview", `/learn/${lessonId}`);
  },
  /**
   * The learner confirmed: leave the pinned revision's progress behind, advance the epoch and start
   * the server's newest revision from Not started.
   */
  async discardAndStart() {
    const entry = state.entry;
    if (!entry?.latestRevisionId || entry.latestRevisionId === entry.revisionId)
      return;
    /** @type {ShelfEntry} */
    const next = { ...entry, revisionId: entry.latestRevisionId, lesson: null };
    const failure = await ensureCached(next);
    if (failure) {
      state.notice = failure;
      return render();
    }
    const streams = await localRepository.streams();
    const current = streams.find(
      (candidate) => candidate.id === entry.lessonId,
    ) ?? {
      id: entry.lessonId,
      revisionId: entry.revisionId,
      epoch: entry.epoch,
    };
    const discarded = discardTo(current, next.revisionId);
    await localRepository.saveStream(discarded);
    await rebuildShelf();
    const reopened = state.shelf.find(
      (candidate) => candidate.lessonId === entry.lessonId,
    );
    if (reopened) await openEntry(reopened);
    state.notice = null;
    await render();
    // Tell the server about the new epoch now, so a device that was offline is refused instead of
    // restoring the discarded progress.
    await sync.announce({
      lessonId: discarded.id,
      lessonRevisionId: discarded.revisionId,
      epoch: discarded.epoch,
    });
  },
};

const pwa = installPwa({
  canInterrupt: () => {
    const surface =
      state.surface === "prompt" || state.surface === "settings"
        ? "shelf"
        : state.surface;
    const flow =
      state.surface === "drill"
        ? state.session?.drillFlow
        : state.session?.flow;
    return canInterrupt(surface, flow ?? null);
  },
});

async function render() {
  if (state.surface === "shelf") {
    await rebuildShelf();
    renderShelf(root, nav);
  } else if (state.surface === "prompt") {
    renderLessonPrompt(root, nav);
  } else if (state.surface === "settings") {
    renderSettings(root, nav);
  } else if (state.session) {
    const progress = await state.session.rebuildProgress();
    if (state.surface === "overview") {
      renderOverview(root, state.session, progress, nav);
    } else if (state.surface === "drill") renderDrill(root, state.session, nav);
    else renderLearning(root, state.session, progress, nav);
  }
  pwa.notifyRender();
  // The surface is on screen with the new event already stored and queued; only now may a request leave.
  sync.kick();
}

/** Browser Back or Forward: the entry we land on says which surface it showed. */
globalThis.addEventListener("popstate", async (event) => {
  const surface =
    event instanceof PopStateEvent ? field(event.state, "surface") : undefined;
  await restoreFromLocation(typeof surface === "string" ? surface : undefined);
  await render();
});

/**
 * Bring the surface back for the current URL and history entry: on boot, after a reload and after
 * browser Back or Forward. Outside a learning URL that is the shelf, with no learner session.
 * @param {string|undefined} recorded  The surface the history entry recorded, if any
 */
async function restoreFromLocation(recorded) {
  if (location.pathname === "/settings") {
    state.surface = "settings";
    state.session = null;
    state.confirmingDiscard = false;
    return;
  }
  const match = location.pathname.match(/^\/learn\/([^/]+)/);
  if (!match) {
    state.surface = "shelf";
    state.session = null;
    state.confirmingDiscard = false;
    return;
  }
  await openFromUrl(decodeURIComponent(match[1]), recorded);
}

/**
 * A learning URL names a Lesson. Its owner lands on the surface the history entry recorded: the
 * learning shell at its checkpoint, or the drill at its drill URL, and otherwise the overview. A
 * URL typed or followed fresh records nothing and opens the overview, where Resume waits. Anyone
 * else who has not cached the lesson is asked to sign in.
 * @param {string} lessonId
 * @param {string|undefined} recorded  The surface the history entry recorded, if any
 */
async function openFromUrl(lessonId, recorded) {
  const entry = state.shelf.find(
    (candidate) => candidate.lessonId === lessonId,
  );
  if (!entry) {
    state.promptReason = nav.account.signedIn
      ? "This lesson is not on your shelf."
      : "This lesson is not on this device yet.";
    state.surface = "prompt";
    return;
  }
  const reopened = state.session && state.entry?.lessonId === lessonId;
  if (!reopened) {
    const failure = await openEntry(entry);
    if (failure) {
      state.promptReason = failure;
      state.surface = "prompt";
      return;
    }
  }
  const session =
    /** @type {import("../../src/client/learning/session.js").Session} */ (
      state.session
    );
  state.confirmingDiscard = false;
  session.flow = null;
  session.drillFlow = null;
  if (location.pathname === nav.drillPath && session.savedDrillCheckpoint) {
    session.drillFlow = session.savedDrillCheckpoint;
    state.surface = "drill";
  } else if (recorded === "learn" && session.savedCheckpoint) {
    session.flow = session.savedCheckpoint;
    state.surface = "learn";
  } else {
    state.surface = "overview";
  }
  session.surface = state.surface;
  history.replaceState(
    { surface: state.surface },
    "",
    state.surface === "drill" ? nav.drillPath : nav.lessonPath,
  );
}

async function main() {
  const inlined = page.__LESSON__;
  if (inlined) await localRepository.seed(inlined);
  await loadShelf();
  await restoreFromLocation(history.state?.surface);
  await render();
}

main();
