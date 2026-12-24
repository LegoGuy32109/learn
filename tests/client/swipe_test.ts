import { expect, test } from "bun:test";
import { nearestDot, SWIPE, swipeReader } from "../../src/client/ui/swipe.js";

const START = { x: 200, y: 300, time: 0, width: 390, onText: false };

/** One straight drag, a few pixels at a time, and what it did. */
function drag(
  angle: number,
  length: number,
  { start = {}, wait = 0, speed = 0.1 } = {},
) {
  const finger = swipeReader();
  const from = { ...START, ...start };
  finger.start(from);
  const steps: number[] = [];
  let ours = false;
  let time = from.time + wait;
  for (let gone = 3; gone <= length; gone += 3) {
    time += 3 / speed;
    const radians = (angle * Math.PI) / 180;
    const now = finger.move({
      x: from.x + Math.cos(radians) * gone,
      y: from.y + Math.sin(radians) * gone,
      time,
    });
    ours = now.ours;
    if (now.step) steps.push(now.step);
  }
  const { swiped, step } = finger.end(time);
  if (step) steps.push(step);
  return { steps, ours, swiped };
}

test("a drag up to the angle turns one slide, and a steeper one is left to the page", () => {
  for (const angle of [0, 30, 54, -54]) {
    expect(drag(angle, 90).steps, `${angle}`).toEqual([-1]);
    expect(drag(180 - angle, 90).steps, `${180 - angle}`).toEqual([1]);
  }
  for (const angle of [57, 90, 123, -90]) {
    expect(drag(angle, 200), `${angle}`).toEqual({
      steps: [],
      ours: false,
      swiped: false,
    });
  }
});

test("the first pixels decide, so a swipe that drifts down later stays a swipe", () => {
  const finger = swipeReader();
  finger.start(START);
  expect(finger.move({ x: 192, y: 301, time: 20 }).ours).toBe(true);
  expect(finger.move({ x: 170, y: 420, time: 60 })).toEqual({
    ours: true,
    step: 1,
  });
});

test("a slow short drag changes nothing, a quick one does, and neither presses a button", () => {
  expect(drag(180, SWIPE.TRAVEL - 4)).toMatchObject({
    steps: [],
    swiped: true,
  });
  expect(drag(180, SWIPE.TRAVEL - 4, { speed: 1 })).toMatchObject({
    steps: [1],
    swiped: true,
  });
  expect(drag(180, SWIPE.DECIDE - 2)).toMatchObject({ swiped: false });
});

test("the screen's sides and a long press on a sentence stay with the browser", () => {
  expect(drag(0, 90, { start: { x: 10 } }).steps).toEqual([]);
  expect(drag(180, 90, { start: { x: 380 } }).steps).toEqual([]);
  const wait = SWIPE.HOLD + 50;
  expect(drag(0, 90, { wait, start: { onText: true } }).steps).toEqual([]);
  expect(drag(0, 90, { wait }).steps).toEqual([-1]);
});

test("a tap goes to the nearest dot, however far beside the dots it is", () => {
  const middles = [100, 116, 132];
  expect([0, 107, 109, 125, 400].map((x) => nearestDot(middles, x))).toEqual([
    0, 0, 1, 2, 2,
  ]);
});
