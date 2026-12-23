// @ts-check
// Tells a swipe from a scroll. The first few pixels decide, and that holds until the finger lifts. The
// browser starts its own scroll after about 10 pixels and never gives it back, so DECIDE stays below
// that. Pure: public/js/slides.js hands it the touches.

/** The numbers to tune on a real phone. */
export const SWIPE = {
  /** Degrees away from level that still count as a swipe. Steeper is a scroll. */
  ANGLE: 55,
  /** Pixels a finger moves before the direction is decided. */
  DECIDE: 6,
  /** Pixels sideways that turn to the next slide, while the finger is still down. */
  TRAVEL: 28,
  /** Pixels that are enough when the finger is fast. */
  FLICK: 12,
  /** Pixels a millisecond that count as fast. */
  SPEED: 0.3,
  /** Pixels at the sides of the screen that belong to the browser's own back swipe. */
  EDGE: 24,
  /** Milliseconds of rest on a sentence, which is a long press to select its text. */
  HOLD: 450,
};

const STEEPEST = Math.tan((SWIPE.ANGLE * Math.PI) / 180);

/** @typedef {{ x: number, y: number, time: number }} Point */

/** Follows one finger at a time. */
export function swipeReader() {
  /** @type {(Point & { across: number, sideways: boolean, turned: boolean, onText: boolean }) | null} */
  let touch = null;

  return {
    /** @param {Point & { width: number, onText: boolean }} start  `width` is the screen's */
    start({ x, y, time, width, onText }) {
      const atEdge = x < SWIPE.EDGE || x > width - SWIPE.EDGE;
      touch = atEdge
        ? null
        : { x, y, time, across: 0, sideways: false, turned: false, onText };
    },
    /** The browser keeps this touch. */
    leave() {
      touch = null;
    },
    /**
     * `ours` when the page should not scroll, and `step` when the slide changes now.
     * @param {Point} now
     * @returns {{ ours: boolean, step: -1 | 0 | 1 }}
     */
    move({ x, y, time }) {
      if (!touch) return { ours: false, step: 0 };
      const down = y - touch.y;
      touch.across = x - touch.x;
      if (!touch.sideways) {
        if (Math.hypot(touch.across, down) < SWIPE.DECIDE) {
          return { ours: false, step: 0 };
        }
        const held = touch.onText && time - touch.time > SWIPE.HOLD;
        if (held || Math.abs(down) > Math.abs(touch.across) * STEEPEST) {
          touch = null;
          return { ours: false, step: 0 };
        }
        touch.sideways = true;
      }
      if (touch.turned || Math.abs(touch.across) < SWIPE.TRAVEL) {
        return { ours: true, step: 0 };
      }
      touch.turned = true;
      return { ours: true, step: touch.across < 0 ? 1 : -1 };
    },
    /**
     * The finger lifted, or the browser took the touch. `swiped` when it was a swipe and no tap.
     * @param {number} time
     * @returns {{ swiped: boolean, step: -1 | 0 | 1 }}
     */
    end(time) {
      const last = touch;
      touch = null;
      if (!last?.sideways) return { swiped: false, step: 0 };
      const { across } = last;
      const speed = Math.abs(across) / Math.max(1, time - last.time);
      const flick =
        !last.turned && Math.abs(across) >= SWIPE.FLICK && speed >= SWIPE.SPEED;
      return { swiped: true, step: !flick ? 0 : across < 0 ? 1 : -1 };
    },
  };
}

/** The dot nearest to a tap, from the middle of each. @param {number[]} middles @param {number} x */
export function nearestDot(middles, x) {
  let best = 0;
  middles.forEach((middle, index) => {
    if (Math.abs(middle - x) < Math.abs(middles[best] - x)) best = index;
  });
  return best;
}
