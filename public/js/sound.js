// @ts-check
// Notes on the page: the staves, the play buttons, and the one player behind all of them. Nothing
// plays before a press. A second press stops it, and so does another Sound or leaving the screen.
import { tuneReader } from "../../src/client/pwa/tune-reader.js";
import { icon, PLAY, STOP } from "../../src/client/ui/controls.js";
import { waveFile } from "../../src/client/ui/wave.js";
import { readTune, spokenTune } from "../../src/shared/lessons/tune.js";

/** @typedef {import("../../src/client/pwa/tune-reader.js").TuneMoment} TuneMoment */

const NOT_HERE = "The notes need a connection the first time. Try again.";
const NOT_PLAYED = "The sound did not start. Press again.";

/** How the staff is drawn: for the width of a phone, in the colors of the page. */
const STAFF = {
  add_classes: true,
  responsive: "resize",
  staffwidth: 300,
  paddingtop: 6,
  paddingbottom: 6,
  paddingleft: 4,
  paddingright: 4,
  format: {
    gchordfont: "sans-serif 13",
    annotationfont: "sans-serif 13",
    vocalfont: "sans-serif 13",
    voicefont: "sans-serif 13",
  },
};

/** The moments of a drawn staff, for the notes to light up. @type {WeakMap<Element, TuneMoment[]>} */
const moments = new WeakMap();

/** @type {HTMLAudioElement | null} */
let player = null;
/** What plays now, and how to stop it. @type {{ button: HTMLElement, stop: () => void } | null} */
let playing = null;

export function stopSound() {
  playing?.stop();
}

/**
 * @param {HTMLElement} root  Holds what `soundView` drew
 * @param {import("../../src/shared/lessons/types.d.ts").Lesson} lesson
 */
export function bindSounds(root, lesson) {
  stopSound();
  const buttons = [...root.querySelectorAll("[data-sound]")];
  const staves = [...root.querySelectorAll("[data-staff]")];
  if (!buttons.length && !staves.length) return;
  // Asked for now, because a phone lets a sound start only right after a press.
  tuneReader().catch(() => {});

  /** The notes at a place: "3" for a Sound, "3.0" for a slide of staves. @param {string} [place] */
  const abcOf = (place = "") => {
    const [number, slide] = place.split(".").map(Number);
    const entry = lesson.media?.[number];
    if (!entry || "quote" in entry) return "";
    if ("sound" in entry) return entry.sound.abc;
    const step = entry.slides.steps[slide];
    return "abc" in step ? step.abc : "";
  };
  // The library measures its text on the page, so a staff in a closed part waits until that opens.
  const watch = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !(target instanceof HTMLElement)) continue;
      watch.unobserve(target);
      drawStaff(target, abcOf(target.dataset.staff));
    }
  });
  for (const staff of staves) watch.observe(staff);

  for (const button of buttons) {
    if (!(button instanceof HTMLElement)) continue;
    button.addEventListener("click", () => {
      const { sound } = button.dataset;
      const staff = staves.find(
        (one) => one instanceof HTMLElement && one.dataset.staff === sound,
      );
      press(button, abcOf(sound), staff);
    });
  }
}

/** @param {HTMLElement} staff @param {string} abc */
async function drawStaff(staff, abc) {
  try {
    const reader = await tuneReader();
    const [tune] = reader.renderAbc(staff, abc, STAFF);
    moments.set(staff, tune.setTiming());
    if (staff.hasAttribute("aria-label")) return;
    const { voices } = readTune(reader, abc);
    staff.setAttribute("role", "img");
    staff.setAttribute("aria-label", `Staff: ${spokenTune(voices)}`);
  } catch {
    staff.textContent = NOT_HERE;
  }
}

/**
 * @param {HTMLElement} button
 * @param {string} abc
 * @param {Element | undefined} staff
 */
async function press(button, abc, staff) {
  const again = playing?.button === button;
  stopSound();
  if (again) return;
  const note = button.parentElement?.querySelector(".soundnote");
  /** @param {string} words */
  const say = (words) => {
    if (note) note.textContent = words;
  };
  say("");
  let reader;
  try {
    reader = await tuneReader();
  } catch {
    return say(NOT_HERE);
  }
  const { notes, seconds } = readTune(reader, abc);
  if (!notes.length || !button.isConnected) return;
  const file = new Blob([waveFile(notes)], { type: "audio/wav" });
  const url = URL.createObjectURL(file);
  player ??= new Audio();
  const audio = player;
  const label = button.getAttribute("aria-label") ?? "";
  const light = lights(staff, seconds);
  /** @param {string} path @param {string} name */
  const face = (path, name) => {
    button.setAttribute("aria-label", name);
    const [sign] = button.getElementsByTagName("svg");
    if (sign) sign.outerHTML = icon(path);
    const words = button.querySelector("span");
    if (words) words.textContent = name;
  };
  const mine = {
    button,
    stop() {
      if (playing !== mine) return;
      playing = null;
      audio.pause();
      audio.onended = null;
      audio.onpause = null;
      URL.revokeObjectURL(url);
      light(-1);
      face(PLAY, label);
    },
  };
  // Another press can have come first while the library loaded.
  stopSound();
  playing = mine;
  face(STOP, "Stop");
  audio.src = url;
  audio.onended = mine.stop;
  try {
    await audio.play();
  } catch {
    if (playing === mine) say(NOT_PLAYED);
    return mine.stop();
  }
  // The phone can stop it too, for a call or another application.
  audio.onpause = mine.stop;
  const follow = () => {
    if (playing !== mine) return;
    if (!button.isConnected) return mine.stop();
    light(audio.currentTime);
    requestAnimationFrame(follow);
  };
  follow();
}

/**
 * Light the notes of a staff as they play. The library times its drawing at a tempo of its own, so its
 * moments are stretched to the length of the sound.
 * @param {Element | undefined} staff
 * @param {number} seconds
 * @returns {(now: number) => void}  -1 turns them all off
 */
function lights(staff, seconds) {
  const drawn = (staff && moments.get(staff)) ?? [];
  const total = drawn.at(-1)?.milliseconds ?? 0;
  let shown = -1;
  return (now) => {
    const at = total ? (now / seconds) * total : -1;
    const next =
      now < 0
        ? -1
        : drawn.findLastIndex(({ milliseconds }) => milliseconds <= at + 1);
    if (next === shown) return;
    /** @param {number} index @param {boolean} on */
    const turn = (index, on) => {
      for (const element of drawn[index]?.elements?.flat() ?? []) {
        element.classList.toggle("on", on);
      }
    };
    turn(shown, false);
    turn(next, true);
    shown = next;
  };
}
