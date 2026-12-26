// @ts-check
// Boot module: seeds the inlined lesson, builds the shelf from the server and this device, picks the
// surface from the URL and routes between surface entries. One learner session exists at a time,
// for the Lesson Revision the opened Lesson is pinned to. A correction moves the learner to the
// Lesson's newest revision: on opening it, on Continue from a Card, and on leaving feedback.
//
// The overview and the learning shell share the stable URL `/learn/<lesson-id>`, so the URL alone
// cannot name the surface. Every history entry therefore records its surface in `history.state`,
// which survives reload and comes back with browser Back and Forward. Boot and `popstate` restore
// the surface from that record and the flows from the saved checkpoints; the URL and the surface
// on screen never disagree.
import { movedFlow } from "../../src/client/learning/moved.js";
import { createSession } from "../../src/client/learning/session.js";
import { field } from "../../src/shared/json.js";
import { commentStore } from "../../src/client/comments/store.js";
import { holdFor, stillHolds } from "../../src/client/storage/holder.js";
import { localRepository } from "../../src/client/storage/repository.js";
import {
  buildShelf,
  correctedTo,
  discardTo,
  pinOnOpen,
} from "../../src/client/library/shelf-model.js";
import {
  fetchRevision,
  changeTags,
  eraseLessons,
  fetchShelf,
  restoreLessons,
  setArchived,
} from "../../src/client/library/remote.js";
import { installPwa } from "../../src/client/pwa/register.js";
import { canInterrupt } from "../../src/client/pwa/update-policy.js";
import { createSyncClient } from "../../src/client/sync/client.js";
import { createTransport } from "../../src/client/sync/transport.js";
import {
  mountSyncStatus,
  withDraftPreserved,
} from "../../src/client/sync/status.js";
import {
  keepShelfScroll,
  renderLessonPrompt,
  renderShelf,
  shelfKey,
  shelfScroll,
} from "./shelf.js";
import { renderOverview } from "./overview.js";
import { newAttempt, renderLearning } from "./learn.js";
import { renderDrill } from "./drill.js";
import { renderDeleted } from "./deleted.js";
import { renderMemory } from "./memory.js";
import { renderSettings } from "./settings.js";
import { comments } from "./comments.js";

/** @typedef {import("../../src/client/library/shelf-model.js").ShelfEntry} ShelfEntry */
/** @typedef {import("../../src/client/library/shelf-model.js").RemoteLesson} RemoteLesson */
/** Every surface the shell can show. @typedef {"shelf"|"overview"|"learn"|"drill"|"prompt"|"settings"|"deleted"|"memory"} Surface */

/** Surfaces that show no lesson, and their address. @type {ReadonlyMap<string, Surface>} */
const PLACES = new Map([
  ["/settings", "settings"],
  ["/deleted", "deleted"],
  ["/memory", "memory"],
]);

/** What a session or the update policy calls a surface: one without a lesson is like the shelf. @param {Surface} surface */
function lessonSurface(surface) {
  return surface === "overview" || surface === "learn" || surface === "drill"
    ? surface
    : "shelf";
}

/** The values the server inlined into this page. */
const page =
  /** @type {typeof globalThis & import("./globals.d.ts").PageGlobals} */ (
    globalThis
  );

/** @type {{ signedIn: boolean, displayName: string | null, message?: string }} */
let account = page.__SESSION__ ?? { signedIn: false, displayName: null };
if (page.__SESSION__?.accountId) holdFor(page.__SESSION__.accountId);
const root = /** @type {HTMLElement} */ (document.querySelector("#app"));

/**
 * Background sync for the signed-in account. Every event is stored and queued locally first; a cycle
 * runs only after a render (`kick`), when the network returns, or on the retry timer. The compact
 * state shows in the shell outside the surface root.
 */
const showSync = mountSyncStatus(document.querySelector("#sync-status"), {
  onDiscard: adoptRemoteEpoch,
});
/** The last state the sync client reported. @type {import("../../src/client/sync/client.js").SyncState} */
let synced = { status: "hidden", remote: null, message: null, outbox: 0 };
/** The shelf is being fetched, which the learner sees as syncing too. */
let fetching = false;
/** The last reading of the server's list, so that a second one can wait for it. */
let loading = Promise.resolve();
/** How often the server was asked for the list, and which of those questions the list on this page answers. */
let asked = 0;
let answered = 0;
/** How often this page changed the list itself. An answer from before the last change is out of date. */
let changes = 0;
const sync = createSyncClient({
  repository: localRepository,
  transport: createTransport(),
  onStatus: (next) => {
    const sent =
      synced.outbox > 0 && next.outbox === 0 && next.status === "synced";
    synced = next;
    if (!fetching || next.status === "hidden") showSync(next);
    if (sent) countAgain();
  },
  hold: holdRevisions,
});
sync.setEnabled(account.signedIn);
comments.setSignedIn(account.signedIn);
comments.watch(() => {
  if (state.surface === "shelf" || state.surface === "overview") nav.refresh();
});
/** The page can hear in more than one way that it is back; within this time that is one return. */
const BACK_MS = 50;
/** After a return the network can need a moment. A list that did not come is asked for once more. */
const AGAIN_MS = 3000;
/** @type {ReturnType<typeof setTimeout>|undefined} */
let waking;
function wake() {
  sync.wake();
  comments.sync();
  clearTimeout(waking);
  waking = setTimeout(freshen, BACK_MS);
}
globalThis.addEventListener("online", wake);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") wake();
});
globalThis.addEventListener("pageshow", (event) => {
  if (event instanceof PageTransitionEvent && event.persisted) wake();
});

const state = {
  /** @type {Surface} */
  surface: "shelf",
  /** @type {ShelfEntry[]} */
  shelf: [],
  /** The server's newest known list: this page's fetch, or the one this device kept. Null for a guest. @type {RemoteLesson[]|null} */
  remote: null,
  /** How the last server fetch went, for the shelf's status line. @type {"guest"|"loading"|"ok"|"offline"|"failed"} */
  remoteStatus: "guest",
  /** @type {string|null} */
  notice: null,
  /** @type {ShelfEntry|null} */
  entry: null,
  /** @type {import("../../src/client/learning/session.js").Session|null} */
  session: null,
  /** A newer revision of the open lesson, on this device and waiting for a moment to move to it. @type {import("../../src/shared/lessons/types.d.ts").Lesson|null} */
  correction: null,
  /** The overview is asking the learner to confirm a discard. */
  confirmingDiscard: false,
  /** This page is the offline shell, on a device that keeps an account's list. */
  away: false,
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

/** How many lessons one request deletes for good, so a long list does not run into the server's time limit. */
const ERASE_BATCH = 50;

/** The key of the server's last list among this device's projections. */
const SHELF_PROJECTION = "shelf";

/** The list this device kept from its last visit, so the shelf opens at once and works offline. */
async function keptShelf() {
  const kept = await localRepository.projection(SHELF_PROJECTION);
  // Written only by loadShelf, from the server's reply, under this projection version.
  return Array.isArray(kept) ? /** @type {RemoteLesson[]} */ (kept) : null;
}

/** This page changed the list itself. @param {(list: RemoteLesson[]) => RemoteLesson[]} change */
async function changeList(change) {
  changes += 1;
  state.remote = change(state.remote ?? []);
  await localRepository.projection(SHELF_PROJECTION, state.remote);
}

/**
 * Ask the server for the account's lessons and keep them. Several questions can be on their way at
 * once: an answer never replaces that of a later question, and one from before a change made here is
 * asked for again.
 * @returns {Promise<Awaited<ReturnType<typeof fetchShelf>>|null>}  Null when a later question was answered first
 */
async function askShelf() {
  for (;;) {
    asked += 1;
    const mine = asked;
    const before = changes;
    const fetched = await fetchShelf();
    if (mine < answered) return null;
    if (!fetched.ok) return fetched;
    if (changes !== before) continue;
    answered = mine;
    state.remote = fetched.value.lessons;
    state.remoteStatus = "ok";
    await forgetErased(fetched.value.erased);
    await localRepository.projection(SHELF_PROJECTION, state.remote);
    return fetched;
  }
}

/**
 * The learner came back to the application, which a phone keeps open for days: ask for the lessons
 * that arrived meanwhile. Only the shelf is drawn again. Any other surface stays as it is, and the
 * shelf has the new list when the learner returns to it. Without an answer nothing changes.
 * @param {boolean} [again]  Ask once more when there is no answer
 */
async function freshen(again = true) {
  console.log("FRESHEN");
  await started;
  // Another tab signed in as somebody else, whose lessons do not belong on this page.
  if (!stillHolds()) return;
  if (state.away) return signInAgain();
  if (!account.signedIn) return;
  const before = state.surface;
  const fetched = await askShelf();
  if (fetched && !fetched.ok && fetched.status !== 401 && again) {
    setTimeout(freshen, AGAIN_MS, false);
  }
  if (!fetched?.ok) return;
  // The open lesson was deleted for good on another device.
  if (state.surface === "prompt" && before !== "prompt") return render();
  if (state.surface !== "shelf") return;
  await rebuildShelf();
  if (state.surface === "shelf") renderShelf(root, nav, true);
}

/**
 * This page was opened without a connection, so it was served to nobody in particular, and only a new
 * load signs it in. Take one from the shelf once the server answers, unless the learner is typing.
 */
async function signInAgain() {
  const idle = () =>
    state.surface === "shelf" && document.activeElement?.tagName !== "INPUT";
  if (idle() && (await fetchShelf()).ok && idle()) location.reload();
}

/** Ask the server for the account's lessons, then rebuild. An unreachable server keeps the last known list. */
function loadShelf() {
  loading = readShelf();
  return loading;
}

/**
 * The server has this device's last events now, and its list may be older than that. How far a lesson
 * with a newer revision got is known from its counts alone, so the shelf asks for them again.
 */
async function countAgain() {
  await loading;
  const behind = state.shelf.some(
    (entry) =>
      entry.state !== "not_started" &&
      entry.latestRevisionId !== null &&
      entry.latestRevisionId !== entry.revisionId,
  );
  if (state.surface !== "shelf" || !behind) return;
  await loadShelf();
  if (state.surface === "shelf") await render();
}

async function readShelf() {
  if (!nav.account.signedIn) {
    if (!state.away) state.remote = null;
    state.remoteStatus = state.away ? "offline" : "guest";
  } else {
    state.away = false;
    fetching = true;
    showSync({ ...synced, status: "syncing" });
    const fetched = await askShelf();
    fetching = false;
    // Before the client's first report the word stays: the cycle after the next render settles it.
    if (synced.status !== "hidden") showSync(synced);
    if (fetched?.ok === false) {
      if (fetched.status === 401) {
        nav.account = { signedIn: false, displayName: null };
        state.remoteStatus = "guest";
        await nav.forgetShelf();
      } else {
        state.remoteStatus = fetched.status === 0 ? "offline" : "failed";
      }
    }
  }
  await rebuildShelf();
}

/**
 * Erase this device's copies of lessons that the learner deleted for good, here or on another device.
 * @param {string[]} erased
 */
async function forgetErased(erased) {
  if (!erased.length) return;
  const [revisions, streams] = await Promise.all([
    localRepository.revisions(),
    localRepository.streams(),
  ]);
  const held = new Set([
    ...revisions.map(({ lesson }) => lesson.lessonId),
    ...streams.map(({ id }) => id),
  ]);
  for (const lessonId of erased) {
    if (!held.has(lessonId)) continue;
    await localRepository.forget(lessonId);
    if (state.entry?.lessonId !== lessonId) continue;
    state.entry = null;
    if (!state.session) continue;
    // It was open from the kept list while the server answered.
    state.session = null;
    sync.attach(null);
    state.promptReason = "This lesson was deleted for good.";
    state.surface = "prompt";
  }
}

/**
 * Those of these lessons that only this device has, or null when the server could not say. The list
 * is asked for again first: an old one could lack a lesson that arrived since, and what follows from
 * the answer cannot be undone.
 * @param {string[]} lessonIds
 * @returns {Promise<string[]|null>}
 */
async function onlyHere(lessonIds) {
  const missing = () => {
    const held = new Set((state.remote ?? []).map(({ lessonId }) => lessonId));
    return lessonIds.filter((lessonId) => !held.has(lessonId));
  };
  if (!missing().length) return [];
  await loadShelf();
  return state.remoteStatus === "ok" ? missing() : null;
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
  const { lesson, origin } = fetched.value;
  await localRepository.seed(lesson, origin);
  entry.lesson = lesson;
  return null;
}

/**
 * Bring the content of these revisions to this device, and to the open session if they are its.
 * @type {import("../../src/client/sync/client.js").HoldRevisions}
 */
async function holdRevisions(lessonId, revisionIds) {
  for (const revisionId of revisionIds) {
    let lesson = await localRepository.lesson(revisionId);
    if (!lesson) {
      const fetched = await fetchRevision(lessonId, revisionId);
      if (!fetched.ok) return fetched;
      ({ lesson } = fetched.value);
      await localRepository.seed(lesson, fetched.value.origin);
    }
    if (state.session?.lesson.lessonId === lessonId) {
      state.session.know([lesson]);
    }
  }
  return null;
}

/** The revisions of one Lesson on this device. @param {string} lessonId */
async function revisionsOf(lessonId) {
  const cached = await localRepository.revisions();
  return cached.filter(({ lesson }) => lesson.lessonId === lessonId);
}

/**
 * The content of a newer revision that corrects the entry's, or null when there is none to move to:
 * it could not be loaded, or it is another lesson.
 * @param {ShelfEntry} entry
 * @param {string|null} newest
 */
async function correctionOf(entry, newest) {
  if (!newest || newest === entry.revisionId) return null;
  if (await holdRevisions(entry.lessonId, [newest])) return null;
  const contents = new Map(
    (await revisionsOf(entry.lessonId)).map(({ lesson }) => [
      lesson.revisionId,
      lesson,
    ]),
  );
  const lesson = contents.get(newest);
  const events = await localRepository.events("learning_events");
  return lesson ? correctedTo(entry, lesson, contents, events) : null;
}

/**
 * A pull named the lesson's newest revision. When it corrects the open one, it waits for the learner
 * to finish what is on screen; the overview shows it at once.
 * @param {string} newest
 */
async function noticeNewest(newest) {
  const { entry, session } = state;
  if (!entry || !session || entry.revisionId === newest) return;
  if (state.correction?.revisionId === newest) return;
  const lesson = await correctionOf(entry, newest);
  if (!lesson || state.session !== session) return;
  state.correction = lesson;
  if (state.surface === "overview" && (await takeCorrection())) await render();
}

/**
 * Move the open lesson to the correction that waits, with the learner's place in it.
 * @returns {Promise<boolean>}
 */
async function takeCorrection() {
  const { entry, session: before, correction: lesson } = state;
  if (!entry || !before || !lesson) return false;
  // The kept list may be older than this; it must not lead back to the earlier revision.
  await changeList((list) =>
    list.map((one) =>
      one.lessonId === entry.lessonId
        ? { ...one, latestRevisionId: lesson.revisionId, sameAsLatest: [] }
        : one,
    ),
  );
  await enter({
    ...entry,
    title: lesson.title,
    revisionId: lesson.revisionId,
    latestRevisionId: lesson.revisionId,
    lesson,
    outdated: false,
  });
  const { session } = state;
  if (!session) return false;
  session.surface = before.surface;
  session.flow =
    before.flow &&
    movedFlow(
      before.lesson,
      lesson,
      before.flow,
      session.standing(),
      session.learningEvents,
      newAttempt(),
    );
  return true;
}

/**
 * Open one Lesson: cache its pinned revision, move to a correction if there is one, pin the stream,
 * and load its learner session.
 * @param {ShelfEntry} entry
 * @returns {Promise<string|null>}  A message when the Lesson could not be opened
 */
async function openEntry(entry) {
  const failure = await ensureCached(entry);
  if (failure) return failure;
  const lesson = entry.outdated
    ? null
    : await correctionOf(entry, entry.latestRevisionId);
  await enter(
    lesson
      ? {
          ...entry,
          title: lesson.title,
          revisionId: lesson.revisionId,
          lesson,
        }
      : entry,
  );
  return state.session ? null : "Could not load this lesson.";
}

/** Pin the stream to the entry's revision, which is on this device, and load its session. @param {ShelfEntry} entry */
async function enter(entry) {
  const streams = await localRepository.streams();
  const stream = pinOnOpen(
    streams.find((candidate) => candidate.id === entry.lessonId),
    entry,
  );
  await localRepository.saveStream(stream);
  if (!entry.lesson) {
    state.session = null;
    return;
  }
  const session = createSession(
    entry.lesson,
    stream,
    { onEvidence: () => sync.kick() },
    await revisionsOf(entry.lessonId),
  );
  await session.load();
  state.entry = entry;
  state.session = session;
  state.correction = null;
  state.confirmingDiscard = false;
  sync.attach(
    {
      lessonId: entry.lessonId,
      lessonRevisionId: entry.revisionId,
      epoch: stream.epoch,
    },
    mergeRemoteEvidence,
    noticeNewest,
  );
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

/** Why a learning URL opens nothing. @param {ShelfEntry|undefined} entry */
function whyClosed(entry) {
  if (entry) {
    return "This lesson was deleted. You can restore it under Deleted lessons in Settings.";
  }
  return account.signedIn
    ? "This lesson is not on your shelf."
    : "This lesson is not on this device yet.";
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
    comments.setSignedIn(value.signedIn);
    if (value.signedIn) {
      sync.kick();
      comments.sync();
    }
  },
  /**
   * Where a comment on this lesson belongs. A guest leaves none; offline the page does not
   * know its account, but the device does.
   * @param {import("../../src/shared/lessons/types.js").Lesson} lesson
   */
  commentPlace(lesson) {
    return {
      lesson,
      path: nav.lessonPath,
      write: account.signedIn || state.away,
    };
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
  /** The server's list is known, from this visit or the last one. */
  get shelfKnown() {
    return Boolean(state.remote?.length);
  },
  /** Offline, so the page does not know its account, but the device kept that account's list. */
  get away() {
    return state.away;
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
      state.session.surface = lessonSurface(surface);
    }
    if (lessonSurface(surface) === "shelf" && surface !== "prompt") {
      state.session = null;
      state.correction = null;
      sync.attach(null);
    }
    if (surface === "overview") await takeCorrection();
    if (path !== undefined && !replace) {
      history.pushState({ surface }, "", path);
    } else history.replaceState({ surface }, "", path ?? location.pathname);
    await render();
  },
  async refresh() {
    await render();
  },
  /**
   * The learner leaves a Card or feedback for `flow`. A correction that waited is taken now.
   * @param {import("../../src/client/learning/session.js").Session} session
   * @param {import("../../src/client/learning/flow.js").Flow} flow
   * @returns {Promise<import("../../src/client/learning/session.js").Session>}  The session to go on with
   */
  async goOn(session, flow) {
    session.flow = flow;
    if (state.session === session) await takeCorrection();
    return state.session ?? session;
  },
  /** Drop the kept list and comments, so the next person on this device does not see them. */
  async forgetShelf() {
    changes += 1;
    state.remote = null;
    await comments.forget();
    await localRepository.projection(SHELF_PROJECTION, []);
  },
  /** The account is deleted: erase what it kept here, and start as a visitor. */
  async clearDevice() {
    changes += 1;
    sync.setEnabled(false);
    comments.setSignedIn(false);
    await localRepository.clear();
    await commentStore.forget("all");
    location.replace("/#account-deleted");
  },
  /**
   * Put lessons away, or bring them back. The shelf changes only once the server has agreed. A
   * lesson the server does not have cannot be put away; it is left as it is and named in the answer.
   * @param {string[]} lessonIds
   * @param {boolean} archived
   * @returns {Promise<{ moved: string[], onlyHere: string[] }|null>}  Null when it failed
   */
  async archive(lessonIds, archived) {
    state.notice = null;
    const local = archived ? await onlyHere(lessonIds) : [];
    if (!local) {
      state.notice =
        "Could not archive. The server did not answer when asked which lessons it has.";
      await render();
      return null;
    }
    const moved = lessonIds.filter((lessonId) => !local.includes(lessonId));
    if (!moved.length) return { moved, onlyHere: local };
    const outcome = await setArchived(moved, archived);
    if (!outcome.ok) {
      state.notice = archived
        ? `Could not archive. ${outcome.message}`
        : `Could not restore. ${outcome.message}`;
      await render();
      return null;
    }
    const changed = new Set(moved);
    await changeList((list) =>
      list.map((lesson) =>
        changed.has(lesson.lessonId) ? { ...lesson, archived } : lesson,
      ),
    );
    await rebuildShelf();
    await render();
    return { moved, onlyHere: local };
  },
  /**
   * Put deleted lessons back on the shelf. Only the learner can: an agent that deleted one cannot.
   * @param {string[]} lessonIds
   * @returns {Promise<boolean>}
   */
  async restore(lessonIds) {
    state.notice = null;
    const outcome = await restoreLessons(lessonIds);
    if (!outcome.ok) {
      state.notice = `Could not restore. ${outcome.message}`;
      return false;
    }
    const back = new Set(lessonIds);
    await changeList((list) =>
      list.map((lesson) => {
        if (!back.has(lesson.lessonId)) return lesson;
        const { deletedAt: _at, deletedBy: _by, ...live } = lesson;
        return live;
      }),
    );
    return true;
  },
  /**
   * Delete archived or deleted lessons for good, on the server and here. The learner confirmed.
   * @param {string[]} lessonIds
   * @returns {Promise<string[]>}  Those that are gone
   */
  async eraseForGood(lessonIds) {
    state.notice = null;
    /** @type {string[]} */
    const gone = [];
    for (let at = 0; at < lessonIds.length; at += ERASE_BATCH) {
      const batch = lessonIds.slice(at, at + ERASE_BATCH);
      const outcome = await eraseLessons(batch);
      if (!outcome.ok) {
        state.notice = `${gone.length ? "Not everything was deleted" : "Nothing was deleted"}. ${outcome.message}`;
        break;
      }
      gone.push(...outcome.value.erased);
    }
    if (state.notice === null && gone.length < lessonIds.length) {
      state.notice =
        "Some of these lessons are on the shelf again, so they were not deleted.";
    }
    if (!gone.length) return gone;
    const erased = new Set(gone);
    await changeList((list) =>
      list.filter(({ lessonId }) => !erased.has(lessonId)),
    );
    await forgetErased(gone);
    comments.sync();
    return gone;
  },
  /**
   * Erase lessons that only this device has. The learner confirmed; the server is asked once more,
   * because the question may have stood open for a while.
   * @param {string[]} lessonIds
   * @returns {Promise<number>}  How many are gone
   */
  async erase(lessonIds) {
    state.notice = null;
    const local = await onlyHere(lessonIds);
    if (!local) {
      state.notice =
        "Nothing was deleted. The server did not answer when asked which lessons it has.";
      return 0;
    }
    for (const lessonId of local) await localRepository.forget(lessonId);
    return local.length;
  },
  /**
   * Add tags to lessons and take tags off them. The shelf changes only once the server has agreed.
   * @param {string[]} lessonIds
   * @param {{ add?: string[], remove?: string[] }} change
   * @returns {Promise<string|null>}  Why it failed, or null
   */
  async tag(lessonIds, change) {
    const outcome = await changeTags(lessonIds, change);
    if (!outcome.ok) return outcome.message;
    const changed = new Map(
      outcome.value.lessons.map(({ lessonId, tags }) => [lessonId, tags]),
    );
    await changeList((list) =>
      list.map((lesson) => ({
        ...lesson,
        tags: changed.get(lesson.lessonId) ?? lesson.tags,
      })),
    );
    await rebuildShelf();
    await render();
    return null;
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
    if (!entry || entry.deletedAt !== null) {
      if (state.surface !== "prompt") return;
      state.promptReason = whyClosed(entry);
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
    const surface = lessonSurface(state.surface);
    const flow =
      state.surface === "drill"
        ? state.session?.drillFlow
        : state.session?.flow;
    return canInterrupt(surface, flow ?? null);
  },
});

/** What is on screen, down to the Card or Question: when it changes, the page starts at its top. */
function position() {
  const flow =
    state.surface === "drill" ? state.session?.drillFlow : state.session?.flow;
  return JSON.stringify([
    state.surface,
    state.surface === "shelf" ? null : state.entry?.lessonId,
    flow && [
      flow.screen,
      flow.conceptIndex,
      flow.cardIndex,
      flow.queue,
      flow.feedback !== null,
    ],
  ]);
}
let shownPosition = "";

async function render() {
  await paint();
  const next = position();
  if (next !== shownPosition) {
    shownPosition = next;
    comments.close();
    scrollTo(0, state.surface === "shelf" ? shelfScroll() : 0);
  }
  pwa.notifyRender();
  // The surface is on screen with the new event already stored and queued; only now may a request leave.
  sync.kick();
}

async function paint() {
  if (state.surface === "shelf") {
    await rebuildShelf();
    renderShelf(root, nav);
  } else if (state.surface === "prompt") {
    renderLessonPrompt(root, nav);
  } else if (state.surface === "settings") {
    renderSettings(root, nav);
  } else if (state.surface === "deleted") {
    await rebuildShelf();
    renderDeleted(root, nav);
  } else if (state.surface === "memory") {
    renderMemory(root, nav);
  } else if (state.session) {
    const progress = await state.session.rebuildProgress();
    if (state.surface === "overview") {
      renderOverview(root, state.session, progress, nav);
    } else if (state.surface === "drill") renderDrill(root, state.session, nav);
    else renderLearning(root, state.session, progress, nav);
  }
}

addEventListener(
  "scroll",
  () => {
    if (state.surface === "shelf") keepShelfScroll();
  },
  { passive: true },
);
document.addEventListener("keydown", (event) => {
  if (state.surface === "shelf") shelfKey(event, nav);
});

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
  const place = PLACES.get(location.pathname);
  if (place) {
    state.surface = place;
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
  if (!entry || entry.deletedAt !== null) {
    state.promptReason = whyClosed(entry);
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
    session.flow = session.resume(newAttempt());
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
  if (inlined) await localRepository.seed(inlined, page.__ORIGIN__);
  await comments.load();
  // The page puts itself back where it was; the browser would do it before the lessons are drawn.
  history.scrollRestoration = "manual";
  if (account.signedIn) {
    state.remote = await keptShelf();
    state.remoteStatus = "loading";
    if (location.pathname === "/") await render();
  } else if (!inlined) {
    // The service worker serves one shell to everybody, so offline the page comes without a session.
    state.remote = await keptShelf();
    state.away = Boolean(state.remote?.length);
    comments.setSignedIn(false, state.away);
  }
  await loadShelf();
  comments.sync();
  // A lesson opened from the kept list while the server answered stays open.
  if (state.session) return;
  await restoreFromLocation(history.state?.surface);
  await render();
}

const started = main();
