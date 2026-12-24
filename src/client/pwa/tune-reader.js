// @ts-check
// abcjs, the library that reads and draws notes. It is larger than all the application's own code,
// so it is not a part of the shell: a device gets it with the first lesson that has a Sound, and the
// service worker keeps it for later and for offline.
import { TUNE_READER } from "./sw-routing.js";

/** @typedef {import("../../shared/lessons/tune.js").AbcReader & { renderAbc: (element: Element, abc: string, options: object) => DrawnTune[] }} TuneReader */
/** @typedef {import("../../shared/lessons/tune.js").Tune & { setTiming: () => TuneMoment[] }} DrawnTune */
/** A moment in a drawn tune, and what is drawn for it. @typedef {{ type: string, milliseconds: number, elements?: Element[][] }} TuneMoment */

/** @type {Promise<TuneReader> | null} */
let loading = null;

/** Whether a lesson has notes to read. @param {Pick<import("../../shared/lessons/types.d.ts").Lesson, "media">} lesson */
export function hasNotes(lesson) {
  return (lesson.media ?? []).some(
    (entry) =>
      "sound" in entry ||
      ("slides" in entry && entry.slides && !("svg" in entry.slides)),
  );
}

/** The library, loaded once. A failed try leaves the next one free to work. */
export function tuneReader() {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TUNE_READER;
    script.onload = () => {
      const { ABCJS } = /** @type {{ ABCJS?: TuneReader }} */ (
        /** @type {unknown} */ (globalThis)
      );
      if (ABCJS) resolve(ABCJS);
      else reject(new Error("The notes reader did not start"));
    };
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("The notes reader could not be loaded"));
    };
    document.head.append(script);
  });
  return loading;
}

/** Bring the library to this device with a lesson that needs it, for when it is offline. @param {import("../../shared/lessons/types.d.ts").Lesson} lesson */
export function keepTuneReader(lesson) {
  if (!hasNotes(lesson)) return;
  // The worker stores what it fetches. Without a connection the first press asks again.
  fetch(TUNE_READER).catch(() => {});
}
