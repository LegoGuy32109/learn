// @ts-check
// The drawings that Slides show. A drawing is a small SVG that an agent wrote as text, and each slide
// names what it changes in it. The resolver refuses a drawing with anything outside the lists below,
// and the browser builds its picture from the same lists, whatever is stored.
//
// Nothing an author wrote is copied to the page as it is. The text is read into elements and
// attributes, each one is checked, and only what passed is written out again.

/** Colors with a shade of their own in each theme. `black` and `white` are the same in both. */
export const DRAWING_COLORS = [
  "ink",
  "soft",
  "line",
  "paper",
  "black",
  "white",
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
];
export const DRAWING_CHARACTERS = 8000;
export const DRAWING_ELEMENTS = 200;
export const DRAWING_DEPTH = 12;
/** The most slides in one set. */
export const MAX_STEPS = 10;
/** The most changes on one slide. */
export const MAX_CHANGES = 60;
/** Phones show a drawing at about its own size, so a wider one would have text too small to read. */
export const BOX = { width: [240, 400], height: [40, 400] };
export const DRAWING_TAGS = [
  "g",
  "path",
  "line",
  "polyline",
  "polygon",
  "rect",
  "circle",
  "ellipse",
  "text",
  "tspan",
];

const NUMBER = "-?(?:\\d+(?:\\.\\d+)?|\\.\\d+)";
const isNumber = new RegExp(`^${NUMBER}$`);
const isNumbers = new RegExp(`^${NUMBER}(?:[ ,]+${NUMBER})*$`);
const isPath = /^[Mm][MmLlHhVvCcSsQqTtAaZz\d\s,.+-]*$/;
const isTransform = new RegExp(
  `^(?:(?:translate|rotate|scale)\\(${NUMBER}(?:[ ,]+${NUMBER}){0,2}\\) *)+$`,
);
/** @param {string} value */
const isColor = (value) => value === "none" || DRAWING_COLORS.includes(value);
/** @param {string[]} words @returns {(value: string) => boolean} */
const oneOf = (words) => (value) => words.includes(value);
/** @param {string} value */
const isFontSize = (value) =>
  isNumber.test(value) && Number(value) >= 9 && Number(value) <= 60;
/** @param {string} value */
const isShare = (value) =>
  isNumber.test(value) && Number(value) >= 0 && Number(value) <= 1;

/** Every attribute a drawing can have, with the test of its value. @type {Map<string, (value: string) => boolean>} */
const ATTRIBUTES = new Map([
  ["id", (/** @type {string} */ value) => partId(value)],
  ["d", (/** @type {string} */ value) => isPath.test(value)],
  ["points", (/** @type {string} */ value) => isNumbers.test(value)],
  ["transform", (/** @type {string} */ value) => isTransform.test(value)],
  ["fill", isColor],
  ["stroke", isColor],
  ["opacity", isShare],
  ["font-size", isFontSize],
  ["font-weight", oneOf(["400", "600", "normal", "bold"])],
  ["text-anchor", oneOf(["start", "middle", "end"])],
  ["stroke-linecap", oneOf(["butt", "round", "square"])],
  ["stroke-linejoin", oneOf(["miter", "round", "bevel"])],
  ["stroke-dasharray", (/** @type {string} */ value) => isNumbers.test(value)],
  ...[
    "stroke-width",
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "dx",
    "dy",
    "width",
    "height",
  ].map(
    (name) =>
      /** @type {[string, (value: string) => boolean]} */ ([
        name,
        (value) => isNumber.test(value),
      ]),
  ),
]);

/** What a slide can do to a part, for messages. */
export const CHANGES_ALLOWED = "show, hide, move, turn, scale, fill or stroke";

/** @typedef {{ tag: string, attributes: Map<string, string>, children: (DrawnElement | string)[] }} DrawnElement */
/** @typedef {{ id: string, show?: true, hide?: true, move?: number[], turn?: number[], scale?: number[], fill?: string, stroke?: string }} Change */
/** @typedef {{ box: readonly number[], svg: string, steps: readonly { say?: string, alt?: string, do?: readonly Change[] }[] }} Drawing */

/** The ID of a part of a drawing. @param {unknown} value @returns {value is string} */
export function partId(value) {
  return typeof value === "string" && /^[A-Za-z][\w-]{0,39}$/.test(value);
}

/** One tag as an author writes it: its name, its attributes in double quotes, and `/` when it closes itself. */
const DRAWN_TAG = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/y;
const DRAWN_ATTRIBUTE = /([\w:-]+)="([^"<]*)"/g;

/** A short piece of what the author wrote, for a message. @param {string} text */
function shortened(text) {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > 40 ? `${line.slice(0, 40)}...` : line;
}

/**
 * Read a drawing. `root` holds only what the lists allow, and `problems` says what was left out.
 * @param {string} svg
 * @returns {{ root: DrawnElement, ids: Set<string>, problems: string[] }}
 */
export function readDrawing(svg) {
  /** @type {Set<string>} */
  const problems = new Set();
  /** @type {Set<string>} */
  const ids = new Set();
  /** @type {DrawnElement} */
  const root = { tag: "g", attributes: new Map(), children: [] };
  /** The open elements. One that is not allowed is open too, so its end is found, and is not in the drawing. */
  const open = [{ name: "", element: root }];
  const source = svg.slice(0, DRAWING_CHARACTERS);
  let count = 0;
  let from = 0;

  /** @param {string} text */
  const words = (text) => {
    if (!text.trim()) return;
    const { element } = open[open.length - 1];
    if (element.tag === "text" || element.tag === "tspan") {
      element.children.push(text);
    } else {
      problems.add(`"${shortened(text)}" stands outside a <text> element.`);
    }
  };

  while (from < source.length) {
    const start = source.indexOf("<", from);
    words(source.slice(from, start < 0 ? undefined : start));
    if (start < 0) break;
    DRAWN_TAG.lastIndex = start;
    const found = DRAWN_TAG.exec(source);
    if (!found) {
      problems.add(
        `${shortened(source.slice(start, start + 60))} is not a tag a drawing can have. Write each attribute as name="value", and &lt; for a literal <.`,
      );
      from = start + 1;
      continue;
    }
    from = start + found[0].length;
    const [, closing, name, written, empty] = found;
    if (closing) {
      if (open.length > 1 && open[open.length - 1].name === name) open.pop();
      else problems.add(`</${name}> closes nothing.`);
      continue;
    }
    /** @type {DrawnElement} */
    const element = { tag: name, attributes: new Map(), children: [] };
    count += 1;
    const allowed = DRAWING_TAGS.includes(name);
    if (!allowed) {
      problems.add(
        `<${shortened(name)}> is not allowed. Use only ${DRAWING_TAGS.join(", ")}, without an outer <svg>.`,
      );
    }
    for (const [, attribute, value] of allowed
      ? written.matchAll(DRAWN_ATTRIBUTE)
      : []) {
      const passes = ATTRIBUTES.get(attribute);
      if (!passes) {
        problems.add(
          `<${name}> has ${shortened(attribute)}. Use only ${[...ATTRIBUTES.keys()].join(", ")}.`,
        );
      } else if (!passes(value)) {
        const colors =
          attribute === "fill" || attribute === "stroke"
            ? ` Colors are names: none, ${DRAWING_COLORS.join(", ")}.`
            : "";
        problems.add(
          `${attribute}="${shortened(value)}" on <${name}> is not a value it can have.${colors}`,
        );
      } else if (attribute === "id" && ids.has(value)) {
        problems.add(`Two parts have the ID ${value}.`);
      } else {
        if (attribute === "id") ids.add(value);
        element.attributes.set(attribute, value);
      }
    }
    const deep = open.length > DRAWING_DEPTH;
    if (deep) {
      problems.add(
        `Elements stand in each other ${DRAWING_DEPTH} deep at most.`,
      );
    }
    if (allowed && !deep && count <= DRAWING_ELEMENTS) {
      open[open.length - 1].element.children.push(element);
    }
    if (!empty) open.push({ name, element });
  }
  if (open.length > 1) {
    problems.add(`<${open[open.length - 1].name}> is never closed.`);
  }
  if (svg.length > DRAWING_CHARACTERS) {
    problems.add(
      `The drawing has ${svg.length} characters; the most is ${DRAWING_CHARACTERS}.`,
    );
  }
  if (count > DRAWING_ELEMENTS) {
    problems.add(
      `The drawing has ${count} elements; the most is ${DRAWING_ELEMENTS}.`,
    );
  }
  if (!count) problems.add("The drawing is empty.");
  return { root, ids, problems: [...problems] };
}

/** The words in a drawing, in the order they were written. @param {string} svg */
export function drawingWords(svg) {
  /** @param {DrawnElement | string} node @returns {string} */
  const words = (node) =>
    typeof node === "string" ? node : `${node.children.map(words).join("")} `;
  return words(readDrawing(svg).root).trim();
}

/** @param {unknown} value @param {number} length @returns {value is number[]} */
function numbers(value, length) {
  return (
    Array.isArray(value) &&
    value.length === length &&
    value.every((one) => typeof one === "number" && Math.abs(one) <= 10_000)
  );
}

/** Every change with the test of its value. @type {Map<string, (value: unknown) => boolean>} */
const CHANGES = new Map([
  ["show", (/** @type {unknown} */ value) => value === true],
  ["hide", (/** @type {unknown} */ value) => value === true],
  ["move", (/** @type {unknown} */ value) => numbers(value, 2)],
  ["turn", (/** @type {unknown} */ value) => numbers(value, 3)],
  ["scale", (/** @type {unknown} */ value) => numbers(value, 3)],
  [
    "fill",
    (/** @type {unknown} */ value) =>
      typeof value === "string" && isColor(value),
  ],
  [
    "stroke",
    (/** @type {unknown} */ value) =>
      typeof value === "string" && isColor(value),
  ],
]);

/** Whether a value is one change to one part, in the shape the JSON Schema gives it. @param {unknown} value @returns {value is Change} */
export function isChange(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const { id, ...rest } = /** @type {Record<string, unknown>} */ (value);
  const changes = Object.entries(rest);
  return (
    partId(id) &&
    changes.length > 0 &&
    changes.every(([name, given]) => CHANGES.get(name)?.(given) === true)
  );
}

/** @typedef {{ hidden: boolean, move: number[], turn: number[] | null, scale: number[] | null, fill: string | null, stroke: string | null }} PartState */

/**
 * How every changed part looks on one slide, computed from the drawing and the changes up to it, so
 * any slide opens directly. A part whose first change is `show` is hidden until then.
 * @param {Drawing["steps"]} steps
 * @param {number} slide  From 0
 * @returns {Map<string, PartState>}
 */
export function partsOnSlide(steps, slide) {
  /** @type {Map<string, PartState>} */
  const parts = new Map();
  steps.forEach((step, index) => {
    for (const change of step.do ?? []) {
      let part = parts.get(change.id);
      if (!part) {
        part = {
          hidden: change.show === true,
          move: [0, 0],
          turn: null,
          scale: null,
          fill: null,
          stroke: null,
        };
        parts.set(change.id, part);
      }
      if (index > slide) continue;
      if (change.show) part.hidden = false;
      if (change.hide) part.hidden = true;
      part.move = change.move ?? part.move;
      part.turn = change.turn ?? part.turn;
      part.scale = change.scale ?? part.scale;
      part.fill = change.fill ?? part.fill;
      part.stroke = change.stroke ?? part.stroke;
    }
  });
  return parts;
}

/** Text or an attribute's value for the page. A character reference stays, because the author wrote it. @param {string} text */
function drawnText(text) {
  return text
    .replace(/&(?!(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);)/gi, "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** What moves, turns and scales a part, or nothing. `turn` and `scale` name the point that stays in place. @param {PartState} part */
function placedAs({ move: [x, y], turn, scale }) {
  const steps = [];
  if (x || y) steps.push(`translate(${x} ${y})`);
  if (turn) steps.push(`rotate(${turn.join(" ")})`);
  if (scale) {
    const [size, cx, cy] = scale;
    steps.push(
      `translate(${cx} ${cy}) scale(${size}) translate(${-cx} ${-cy})`,
    );
  }
  return steps.join(" ");
}

/**
 * One slide as an `<svg>` element for the page. The style sheet gives each color its shade. A screen
 * reader reads `alt` for the picture. Without one the sentence under it says what it shows.
 * @param {Drawing} drawing
 * @param {number} slide  From 0
 * @param {(color: string) => string} [shade]
 */
export function drawSlide(
  { box, svg, steps },
  slide,
  shade = (color) => `var(--draw-${color})`,
) {
  const parts = partsOnSlide(steps, slide);
  /** @param {DrawnElement | string} node @returns {string} */
  const write = (node) => {
    if (typeof node === "string") return drawnText(node);
    const { tag, children } = node;
    const attributes = new Map(node.attributes);
    const part = parts.get(attributes.get("id") ?? "");
    attributes.delete("id");
    if (part?.hidden) return "";
    if (part?.fill) attributes.set("fill", part.fill);
    if (part?.stroke) attributes.set("stroke", part.stroke);
    for (const name of ["fill", "stroke"]) {
      const color = attributes.get(name);
      if (color && color !== "none") attributes.set(name, shade(color));
    }
    const written = [...attributes]
      .map(([name, value]) => ` ${name}="${drawnText(value)}"`)
      .join("");
    const element = `<${tag}${written}>${children.map(write).join("")}</${tag}>`;
    const placed = part ? placedAs(part) : "";
    return placed ? `<g transform="${placed}">${element}</g>` : element;
  };
  const [width, height] = box.map(Number);
  const { root } = readDrawing(svg);
  const alt = steps[slide].alt;
  const spoken = alt
    ? `role="img" aria-label="${drawnText(alt)}"`
    : 'aria-hidden="true"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" fill="${shade("ink")}" font-size="13" ${spoken}>${root.children
    .map(write)
    .join("")}</svg>`;
}
