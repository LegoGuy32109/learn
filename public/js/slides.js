// @ts-check
// Slides on the page: the arrows, the dots, the arrow keys and a swipe anywhere in the box choose
// which picture shows. Nothing moves. The next picture stands where the last one stood.
import { nearestDot, swipeReader } from "../../src/client/ui/swipe.js";

/** A click that arrives this soon after a swipe is the end of it, and not a tap. */
const CLICK_MS = 400;

/** @param {HTMLElement} root  Holds what `slidesView` drew */
export function bindSlides(root) {
  for (const box of root.querySelectorAll("[data-slides]")) {
    if (box instanceof HTMLElement) bindSet(box);
  }
}

/** @param {HTMLElement} box */
function bindSet(box) {
  const pictures = [...box.querySelectorAll(".picture")];
  const says = [...box.querySelectorAll(".says p")];
  const dots = [...box.querySelectorAll(".dots i")];
  const status = box.querySelector("[role=status]");
  const count = pictures.length;
  let at = 0;

  /** Turn to a slide. After the last one comes the first. @param {number} to */
  const show = (to) => {
    at = ((to % count) + count) % count;
    for (const slides of [pictures, says]) {
      slides.forEach((one, index) => one.classList.toggle("off", index !== at));
    }
    dots.forEach((dot, index) => dot.classList.toggle("on", index === at));
    if (status) {
      const picture = pictures[at].querySelector("[aria-label]");
      const words =
        says[at]?.textContent || picture?.getAttribute("aria-label") || "";
      status.textContent = `${at + 1} of ${count}. ${words}`;
    }
  };

  box.addEventListener("click", (event) => {
    const target = /** @type {Element} */ (event.target);
    const button = target.closest("[data-turn]");
    if (button instanceof HTMLElement) {
      show(at + Number(button.dataset.turn));
    } else if (target.closest(".dots")) {
      const middles = dots.map((dot) => {
        const { left, width } = dot.getBoundingClientRect();
        return left + width / 2;
      });
      show(nearestDot(middles, event.clientX));
    }
  });
  box.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    show(at + step);
  });
  bindSwipe(box, (step) => show(at + step));
}

/**
 * A swipe counts on the whole box, its buttons too, and a drag up or down still scrolls the page.
 * @param {HTMLElement} box
 * @param {(step: number) => void} turn
 */
function bindSwipe(box, turn) {
  const finger = swipeReader();
  let swipedAt = -Infinity;

  /** Whether the learner is choosing text on one of the sentences. */
  const selecting = () => {
    const selection = getSelection();
    return (
      selection?.isCollapsed === false && box.contains(selection.anchorNode)
    );
  };

  box.addEventListener(
    "touchstart",
    (event) => {
      const [touch] = event.touches;
      const onText =
        event.target instanceof Element && !!event.target.closest(".says");
      const zoomed = (globalThis.visualViewport?.scale ?? 1) > 1.05;
      if (event.touches.length > 1 || zoomed || (onText && selecting())) {
        return finger.leave();
      }
      finger.start({
        x: touch.clientX,
        y: touch.clientY,
        time: event.timeStamp,
        width: innerWidth,
        onText,
      });
    },
    { passive: true },
  );
  box.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length > 1) return finger.leave();
      const [touch] = event.touches;
      const { ours, step } = finger.move({
        x: touch.clientX,
        y: touch.clientY,
        time: event.timeStamp,
      });
      // Just after a scroll the browser still owns the touch, and the page cannot hold it back. The
      // slide changes all the same.
      if (ours && event.cancelable) event.preventDefault();
      if (step) turn(step);
    },
    { passive: false },
  );
  for (const name of /** @type {const} */ (["touchend", "touchcancel"])) {
    box.addEventListener(name, (event) => {
      const { swiped, step } = finger.end(event.timeStamp);
      if (swiped) swipedAt = event.timeStamp;
      if (step) turn(step);
    });
  }
  // A swipe that began on a button does not press it.
  box.addEventListener(
    "click",
    (event) => {
      if (event.timeStamp - swipedAt > CLICK_MS) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}

/** Watches the buttons of the Card on screen. @type {IntersectionObserver | null} */
let watching = null;

/**
 * While a Card's buttons are below the screen, its bottom edge fades to show that there is more.
 * @param {HTMLElement} root
 */
export function fadeBelow(root) {
  watching?.disconnect();
  watching = null;
  const actions =
    root.querySelector(".cardbody") && root.querySelector(".footer .actions");
  if (!actions) return;
  const fade = document.createElement("div");
  fade.className = "morebelow";
  fade.hidden = true;
  root.append(fade);
  watching = new IntersectionObserver(([{ isIntersecting }]) => {
    fade.hidden = isIntersecting;
  });
  watching.observe(actions);
}
