// Generated from src/shared/authoring/resolver.js, src/shared/lessons/drawing.js, src/shared/lessons/markup.js, src/shared/lessons/quote.js and src/shared/lessons/tune.js by bun run tools:generate.
// Inspectable, dependency-free lesson/v1 resolver for agents and local scripts.
// The drawings that Slides show. A drawing is a small SVG that an agent wrote as text, and each slide
// names what it changes in it. The resolver refuses a drawing with anything outside the lists below,
// and the browser builds its picture from the same lists, whatever is stored.
//
// Nothing an author wrote is copied to the page as it is. The text is read into elements and
// attributes, each one is checked, and only what passed is written out again.

/** Colors with a shade of their own in each theme. `black` and `white` are the same in both. */
const DRAWING_COLORS = [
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
const DRAWING_CHARACTERS = 8000;
const DRAWING_ELEMENTS = 200;
const DRAWING_DEPTH = 12;
/** The most slides in one set. */
const MAX_STEPS = 10;
/** The most changes on one slide. */
const MAX_CHANGES = 60;
/** Phones show a drawing at about its own size, so a wider one would have text too small to read. */
const BOX = { width: [240, 400], height: [40, 400] };
const DRAWING_TAGS = [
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
const CHANGES_ALLOWED = "show, hide, move, turn, scale, fill or stroke";

/** @typedef {{ tag: string, attributes: Map<string, string>, children: (DrawnElement | string)[] }} DrawnElement */
/** @typedef {{ id: string, show?: true, hide?: true, move?: number[], turn?: number[], scale?: number[], fill?: string, stroke?: string }} Change */
/** @typedef {{ box: readonly number[], svg: string, steps: readonly { say?: string, alt?: string, do?: readonly Change[] }[] }} Drawing */

/** The ID of a part of a drawing. @param {unknown} value @returns {value is string} */
function partId(value) {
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
function readDrawing(svg) {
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
function drawingWords(svg) {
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
function isChange(value) {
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
function partsOnSlide(steps, slide) {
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
function drawSlide(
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

// The inline markup a Card's heading and paragraphs and a Question's feedback may use. The resolver
// refuses a document with anything else, and the browser shows nothing else, whatever is stored.
//
// Both sides read the text with `pieces`, which knows one exact spelling of each tag. Everything
// that is not one of those spellings is text, so a tag, an attribute or a letter case nobody thought
// of can never reach the page as HTML.

const MARKUP_COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
];

/** What an author may write, for messages and documents. */
const MARKUP_ALLOWED =
  '<code>, <em>, <strong>, <sub>, <sup>, <span data-color="red"> and <mark data-color="yellow">';

const COLOR = `(?: data-color="(?:${MARKUP_COLORS.join("|")})")`;
/** One allowed tag, where it starts. A span always names its color; a mark may. */
const TAG = new RegExp(
  `<(?:(code|em|strong|sub|sup)|(span)${COLOR}|(mark)${COLOR}?|/(code|em|strong|sub|sup|span|mark))>`,
  "y",
);
/** Where HTML would start a tag, a comment or a declaration. A `<` before a space or a digit is text. */
const TAG_START = /<(?=[A-Za-z/!?])/g;
/** The longest part of a refused tag a message repeats. */
const QUOTED_MAX = 40;

/**
 * @typedef {{ kind: "text", text: string }
 *   | { kind: "open", name: string, text: string }
 *   | { kind: "close", name: string, text: string }
 *   | { kind: "refused", text: string }} Piece
 */

/**
 * Split authored text into plain text, allowed tags and the start of anything else that HTML would
 * read as a tag.
 * @param {string} source
 * @returns {Piece[]}
 */
function pieces(source) {
  /** @type {Piece[]} */
  const found = [];
  let from = 0;
  for (const { index } of source.matchAll(TAG_START)) {
    if (index > from) {
      found.push({ kind: "text", text: source.slice(from, index) });
    }
    TAG.lastIndex = index;
    const tag = TAG.exec(source);
    if (!tag) {
      found.push({ kind: "refused", text: "<" });
      from = index + 1;
      continue;
    }
    const [text, plain, span, mark, closed] = tag;
    const opened = plain ?? span ?? mark;
    found.push(
      opened
        ? { kind: "open", name: opened, text }
        : { kind: "close", name: closed, text },
    );
    from = index + text.length;
  }
  if (from < source.length) {
    found.push({ kind: "text", text: source.slice(from) });
  }
  return found;
}

/**
 * The refused tag that starts at `index`, short enough for a message.
 * @param {string} source
 * @param {number} index
 */
function quoted(source, index) {
  const text = source.slice(index, index + QUOTED_MAX);
  const end = text.indexOf(">");
  return end < 0 ? `${text}...` : text.slice(0, end + 1);
}

/**
 * Everything in `source` that breaks the markup rule, each named once, in reading order.
 * @param {string} source
 * @returns {{ refused: string[], unpaired: string[] }}
 */
function markupProblems(source) {
  /** @type {Set<string>} */
  const refused = new Set();
  /** @type {Set<string>} */
  const unpaired = new Set();
  /** @type {{ name: string, text: string }[]} */
  const open = [];
  let index = 0;
  for (const piece of pieces(source)) {
    if (piece.kind === "refused") refused.add(quoted(source, index));
    if (piece.kind === "open") open.push(piece);
    if (piece.kind === "close") {
      if (open.at(-1)?.name === piece.name) open.pop();
      else unpaired.add(piece.text);
    }
    index += piece.text.length;
  }
  for (const { text } of open) unpaired.add(text);
  return { refused: [...refused], unpaired: [...unpaired] };
}

/**
 * Text as HTML text. A character reference such as `&lt;` stays, because the author wrote it to show
 * that character, and inside text it can never become a tag.
 * @param {string} text
 */
function asText(text) {
  return text
    .replace(/&(?!(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);)/gi, "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Plain text, such as an option, as authored text: it reads the same once `renderMarkup` shows it.
 * @param {string} text
 */
function plainAsMarkup(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}

/**
 * Authored text as HTML that holds only the allowed tags, each one closed. Text the resolver would
 * refuse today shows as it was typed: older revisions were stored before the rule.
 * @param {string} source
 */
function renderMarkup(source) {
  let html = "";
  /** @type {string[]} */
  const open = [];
  for (const piece of pieces(source)) {
    if (piece.kind === "open") {
      open.push(piece.name);
      html += piece.text;
    } else if (piece.kind === "close") {
      // A closing tag with nothing to close is dropped; one that skips a level closes that level too.
      if (!open.includes(piece.name)) continue;
      while (open.length) {
        const name = open.pop();
        html += `</${name}>`;
        if (name === piece.name) break;
      }
    } else html += asText(piece.text);
  }
  while (open.length) html += `</${open.pop()}>`;
  return html;
}

// The parts of a quote: a paragraph, a formula in rows, or lines whose spaces stay.

/** @typedef {import("./types.d.ts").Quote["text"][number]} QuotedPart */

/** A part as one authored text, the way it reads on the page. @param {QuotedPart} part */
function quotedText(part) {
  if (typeof part === "string") return part;
  if ("lines" in part) return part.lines;
  return part.formula.map((row) => row.join(" ")).join("\n");
}

// Notes in a lesson: ABC text, from the author's words to the notes that sound. ABC is a large
// language and its readers are forgiving, so only a small part of it is accepted here, and what is
// accepted has to add up. The server and the browser read a tune with the same library, abcjs,
// which the caller hands over: the browser loads it only for a lesson that has notes.

/** The most characters in one tune, and the most notes. */
const ABC_CHARACTERS = 2000;
const ABC_NOTES = 400;
/** The longest a tune can last in seconds, with its repeats. */
const TUNE_SECONDS = 30;
/** Quarter notes a minute: the slowest, the fastest, and the tempo of a tune without `Q:`. */
const TEMPO = { least: 40, most: 200, usual: 100 };
/** The most notes at once, and the lowest and highest one: A0 and C8, the ends of a piano. */
const TUNE_VOICES = 8;
const TUNE_PITCH = [21, 108];

/** What the fields before the notes can say. */
const HEADER = {
  X: /^\d{1,4}$/,
  M: /^(none|C\|?|([1-9]|1[0-6])\/(1|2|4|8|16))$/,
  L: /^1\/(1|2|4|8|16|32)$/,
  Q: /^\d{1,2}\/(1|2|4|8|16)=\d{1,3}$/,
  V: /^[A-Za-z0-9]{1,8}( clef=(treble|bass|alto|tenor))?( name="[^"<>&\\]{1,20}")?$/,
  K: /^(none|[A-G][#b]? ?(m|min|minor|maj|major|dor|dorian|phr|phrygian|lyd|lydian|mix|mixolydian|aeo|aeolian|loc|locrian|ion|ionian)?)( clef=(treble|bass|alto|tenor))?$/,
};
const FIELDS =
  "X:, M:4/4, L:1/4, Q:1/4=80, V:1 clef=bass, %%score {1 2} and K:Eb, with K: last";
const SCORE = /^%%(score|staves) [A-Za-z0-9 {}()[\]|]{1,60}$/;
/** What stands between the notes: words in quotes, signs, a change of key or voice. */
const WORDS = /"([^"\n]{1,40})"/g;
const SIGNS = /!(fermata|accent|>|[0-5])!/g;
const INLINE = /\[(K|V):([^\]\n]*)\]/g;
const NOT_NOTES = /[^A-Ga-gz\d\s[\](){}|:<>/,'^_=-]/gu;

/**
 * A tune taken apart: its header, and each line after it.
 * @param {string} abc
 */
function lines(abc) {
  const all = abc.trim().split(/\r?\n/);
  const key = all.findIndex((line) => line.startsWith("K:"));
  return { header: all.slice(0, key + 1), body: all.slice(key + 1) };
}

/** The value of a header field, or undefined. @param {string[]} header @param {string} name */
function field(header, name) {
  return header
    .find((line) => line.startsWith(`${name}:`))
    ?.slice(2)
    .trim();
}

/**
 * Everything in a tune that is outside the accepted part of ABC, in words. This needs no library, so
 * the validator that agents download finds these too.
 * @param {string} abc
 * @returns {string[]}
 */
function tuneProblems(abc) {
  if (abc.length > ABC_CHARACTERS) {
    return [`The notes have at most ${ABC_CHARACTERS} characters.`];
  }
  const { header, body } = lines(abc);
  if (!header.length) {
    return [`The notes need the line K: before them. Before K: go ${FIELDS}.`];
  }
  const problems = new Set();
  const voices = new Set();
  let written = 0;
  for (const line of header) {
    const name = line.slice(0, 1);
    const value = line.slice(2).trim();
    if (SCORE.test(line)) continue;
    const accepted = line[1] === ":" && HEADER[/** @type {"X"} */ (name)];
    if (!accepted || !accepted.test(value)) {
      problems.add(
        `"${line.slice(0, 40)}" cannot stand here. It is ${FIELDS}.`,
      );
    } else if (name === "V") voices.add(value.split(" ")[0]);
  }
  /** @param {string} value */
  const voice = (value) => {
    if (!voices.has(value.trim())) {
      problems.add(`Voice "${value.trim()}" has no V: line before K:.`);
    }
  };
  for (const line of body) {
    if (/^w:/.test(line)) continue;
    if (/^V:/.test(line)) {
      voice(line.slice(2));
      continue;
    }
    const music = line
      .replaceAll(INLINE, (_, name, value) => {
        if (name === "V") voice(value);
        else if (!HEADER.K.test(value.trim())) {
          problems.add(`K:${value} is not a key.`);
        }
        return " ";
      })
      .replaceAll(WORDS, " ")
      .replaceAll(SIGNS, " ");
    if (/^[A-Za-z]:/.test(line) || /^%/.test(line)) {
      problems.add(
        `"${line.slice(0, 40)}" cannot stand among the notes. Lines there are notes, w: with words under them, and V: for a voice.`,
      );
      continue;
    }
    written += music.match(/[A-Ga-g]/g)?.length ?? 0;
    const [sign] = music.match(/![^!\s]*!?/) ?? [];
    const [other] = music.replaceAll(/![^!\s]*!?/g, " ").match(NOT_NOTES) ?? [];
    if (sign) {
      problems.add(
        `${sign} is not a sign here. The signs are !fermata!, !accent! and a finger, !1! to !5!.`,
      );
    }
    if (other) {
      problems.add(
        `"${other}" is not a note or a sign here. Notes are A to G and a to g, a rest is z, and words go in quotes.`,
      );
    }
  }
  if (written > ABC_NOTES) {
    problems.add(`It has ${written} notes, and the most is ${ABC_NOTES}.`);
  }
  return [...problems];
}

/** The words a learner reads on the staff: in quotes, under the notes and beside a voice. @param {string} abc */
function tuneWords(abc) {
  const under = lines(abc).body.filter((line) => line.startsWith("w:"));
  const quoted = [...abc.matchAll(WORDS)].map(([, words]) => words);
  return [...quoted, ...under.map((line) => line.slice(2).trim())].join(" . ");
}

/**
 * What this module uses of abcjs.
 * @typedef {{ parseOnly: (abc: string) => Tune[] }} AbcReader
 * @typedef {object} Tune
 * @property {string[]} [warnings]
 * @property {{ staff?: { key?: { accidentals?: Accidental[] }, voices?: Drawn[][] }[] }[]} lines
 * @property {(options: { chordsOff: boolean }) => { totalDuration: number, tracks: Played[][] }} setUpAudio
 * @typedef {{ acc: string, note: string }} Accidental
 * @typedef {object} Drawn  A note, a rest, a bar line or a change of key on a staff
 * @property {string} el_type
 * @property {string} [type]
 * @property {number} [duration]
 * @property {object} [rest]
 * @property {{ pitch: number, accidental?: string }[]} [pitches]
 * @property {Accidental[]} [accidentals]
 * @property {number} [startTriplet]
 * @property {number} [tripletMultiplier]
 * @property {boolean} [endTriplet]
 * @property {string} [startEnding]
 * @typedef {{ cmd: string, pitch: number, start: number, duration: number }} Played
 */

/** One note that sounds: a MIDI pitch, and when and how long in seconds. @typedef {{ pitch: number, start: number, length: number }} SoundingNote */

/**
 * @typedef {object} TuneReading
 * @property {string[]} problems
 * @property {string[]} voices  What each voice plays, as written: "C4 [E4 G4] | rest F#4"
 * @property {SoundingNote[]} notes  With repeats played out
 * @property {number} seconds
 */

const SPELLED = {
  sharp: "#",
  flat: "b",
  dblsharp: "##",
  dblflat: "bb",
  natural: "",
};

const SIGN_WORDS = {
  "#": "sharp",
  b: "flat",
  "##": "double sharp",
  bb: "double flat",
};

/** Note names as an author reads them: C4 is the C in the middle of a piano. @param {number} pitch @param {string} accidental */
function noteName(pitch, accidental) {
  const step = ((pitch % 7) + 7) % 7;
  const sign = SPELLED[/** @type {"sharp"} */ (accidental)] ?? "";
  return `${"CDEFGAB"[step]}${sign}${4 + Math.floor(pitch / 7)}`;
}

/** How long a bar is, as a part of a whole note, or null when the tune has no meter. @param {string} abc */
function barLength(abc) {
  const meter = field(lines(abc).header, "M") ?? "none";
  if (meter === "none") return null;
  if (meter.startsWith("C")) return 1;
  const [beats, unit] = meter.split("/").map(Number);
  return beats / unit;
}

/** @param {string} abc  Quarter notes a minute. */
function tuneTempo(abc) {
  const tempo = field(lines(abc).header, "Q");
  if (!tempo) return TEMPO.usual;
  const [length, count] = tempo.split("=");
  const [part, whole] = length.split("/").map(Number);
  return ((Number(count) * part) / whole) * 4;
}

/** The voices of a tune, each as one row of everything drawn in it, from the first line to the last. @param {Tune} tune */
function drawnVoices(tune) {
  /** @type {Map<string, Drawn[]>} */
  const voices = new Map();
  for (const line of tune.lines) {
    (line.staff ?? []).forEach((staff, staffIndex) =>
      (staff.voices ?? []).forEach((drawn, voiceIndex) => {
        const name = `${staffIndex}.${voiceIndex}`;
        const key = { el_type: "key", accidentals: staff.key?.accidentals };
        voices.set(name, [...(voices.get(name) ?? []), key, ...drawn]);
      }),
    );
  }
  return [...voices.values()];
}

/**
 * What one voice plays, in words, and how long each of its bars is.
 * @param {Drawn[]} drawn
 */
function readVoice(drawn) {
  /** @type {Map<string, string>} */
  let key = new Map();
  /** Accidentals written in this bar. @type {Map<number, string>} */
  let written = new Map();
  let triplet = 1;
  let length = 0;
  let opens = true;
  /** @type {string[]} */
  const words = [];
  /** `free`: a bar at a repeat, an ending or a double line can be a part of one. @type {{ length: number, free: boolean }[]} */
  const bars = [];
  for (const item of drawn) {
    if (item.el_type === "key") {
      key = new Map(
        (item.accidentals ?? []).map(({ note, acc }) => [
          note.toUpperCase(),
          acc,
        ]),
      );
    } else if (item.el_type === "bar") {
      written = new Map();
      const parts = item.type !== "bar_thin" || !!item.startEnding;
      if (length > 0) {
        bars.push({ length, free: opens || parts });
        words.push("|");
      }
      opens = parts || (length === 0 && opens);
      length = 0;
    } else if (item.el_type === "note") {
      if (item.startTriplet) triplet = item.tripletMultiplier ?? 1;
      length += (item.duration ?? 0) * triplet;
      if (item.endTriplet) triplet = 1;
      const names = (item.pitches ?? []).map(({ pitch, accidental }) => {
        if (accidental) written.set(pitch, accidental);
        const letter = "CDEFGAB"[((pitch % 7) + 7) % 7];
        return noteName(pitch, written.get(pitch) ?? key.get(letter) ?? "");
      });
      if (names.length > 1) words.push(`[${names.join(" ")}]`);
      else words.push(names[0] ?? "rest");
    }
  }
  if (length > 0) bars.push({ length, free: true });
  if (words.at(-1) === "|") words.pop();
  if (bars.length) bars[bars.length - 1].free = true;
  return { words: words.join(" "), bars };
}

const NEAR = 0.0005;

/** A length in quarter notes, for a message. @param {number} length */
const quarters = (length) => String(Math.round(length * 400) / 100);

/** The most notes that sound at the same time. @param {SoundingNote[]} notes */
function together(notes) {
  return Math.max(
    0,
    ...notes.map(
      ({ start }) =>
        notes.filter(
          (other) =>
            other.start <= start + NEAR &&
            other.start + other.length > start + NEAR,
        ).length,
    ),
  );
}

/**
 * Read a tune: what is wrong with it, what it says, and the notes that sound.
 * @param {AbcReader} reader
 * @param {string} abc
 * @returns {TuneReading}
 */
function readTune(reader, abc) {
  const problems = tuneProblems(abc);
  if (!problems.length) {
    try {
      return readAccepted(reader, abc);
    } catch {
      // The library gives up on some repeats and endings that have no partner.
      problems.push(
        "This cannot be read. Look at the repeats, the endings and the brackets.",
      );
    }
  }
  return { problems, voices: [], notes: [], seconds: 0 };
}

/** @param {AbcReader} reader @param {string} abc @returns {TuneReading} */
function readAccepted(reader, abc) {
  /** @type {string[]} */
  const problems = [];
  const tempo = tuneTempo(abc);
  if (tempo < TEMPO.least || tempo > TEMPO.most) {
    problems.push(
      `The tempo is ${Math.round(tempo)} quarter notes a minute. It is ${TEMPO.least} to ${TEMPO.most}.`,
    );
    return { problems, voices: [], notes: [], seconds: 0 };
  }
  const [tune] = reader.parseOnly(abc);
  // The library's own warnings hold HTML around the place. The words before it are enough.
  for (const warning of tune.warnings ?? []) {
    const [, line, column, what] =
      warning.match(/:(\d+):(\d+): ([^:<]*)/) ?? [];
    problems.push(
      `${(what ?? "This cannot be read").trim()}, at line ${line ?? "?"}, character ${column ?? "?"}.`,
    );
  }
  const read = drawnVoices(tune).map(readVoice);
  const bar = barLength(abc);
  read.forEach(({ bars }, voice) => {
    const where = read.length > 1 ? ` of voice ${voice + 1}` : "";
    bars.forEach(({ length, free }, index) => {
      if (bar === null) return;
      if (length > bar + NEAR || (length < bar - NEAR && !free)) {
        problems.push(
          `Bar ${index + 1}${where} has ${quarters(length)} quarter notes, and the meter gives it ${quarters(bar)}.`,
        );
      }
    });
  });
  const lengths = read.map(({ bars }) =>
    bars.reduce((sum, { length }) => sum + length, 0),
  );
  if (lengths.some((length) => Math.abs(length - lengths[0]) > NEAR)) {
    problems.push(
      `The voices are not equally long: ${lengths.map(quarters).join(", ")} quarter notes.`,
    );
  }

  const { totalDuration, tracks } = tune.setUpAudio({ chordsOff: true });
  const whole = 240 / tempo;
  const notes = tracks
    .flat()
    .filter(({ cmd }) => cmd === "note")
    .map(({ pitch, start, duration }) => ({
      pitch,
      start: start * whole,
      length: duration * whole,
    }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const seconds = totalDuration * whole;
  if (!notes.length) problems.push("There are no notes in it.");
  if (seconds > TUNE_SECONDS + NEAR) {
    problems.push(
      `It lasts ${Math.ceil(seconds)} seconds, and the most is ${TUNE_SECONDS}.`,
    );
  }
  if (notes.length > ABC_NOTES) {
    problems.push(
      `It plays ${notes.length} notes, and the most is ${ABC_NOTES}.`,
    );
  } else if (together(notes) > TUNE_VOICES) {
    problems.push(
      `${together(notes)} notes sound at once, and the most is ${TUNE_VOICES}.`,
    );
  }
  if (
    notes.some(({ pitch }) => pitch < TUNE_PITCH[0] || pitch > TUNE_PITCH[1])
  ) {
    problems.push("A note is lower than A0 or higher than C8.");
  }
  return { problems, voices: read.map(({ words }) => words), notes, seconds };
}

/**
 * The voices of a tune for a screen reader: "E flat 4, F 4".
 * @param {string[]} voices
 */
function spokenTune(voices) {
  return voices
    .map((voice) =>
      voice
        .replaceAll(" | ", ", next bar: ")
        .replaceAll(/([A-G])(##|bb|#|b)?(-?\d)/g, (_, letter, sign, octave) =>
          [letter, sign && SIGN_WORDS[/** @type {"#"} */ (sign)], octave]
            .filter(Boolean)
            .join(" "),
        )
        .replaceAll(/(\d|rest) (?=[A-G[r])/g, "$1, ")
        .replaceAll("[", "together ")
        .replaceAll("]", ""),
    )
    .join(". Next voice: ");
}

// @ts-check
// Pure lesson/v1 resolver. It runs unchanged in the browser, on the server and as the
// downloadable validator, so it must not touch the DOM, the network or any storage.
//
// Diagnostics carry a stable code, a JSON Pointer path and a severity. Errors make the
// document invalid. Warnings return with `valid: true`. Diagnostics are sorted by path,
// then code, so the same document always produces the same output.

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOCAL_ID = /^[A-Za-z0-9_-]{1,64}$/;
const RESERVED_NAMES = new Set(["__proto__", "constructor", "prototype"]);
const QUESTION_TYPES = new Set(["mcq", "numeric", "short"]);
const PROVENANCE_FIELDS = [
  "client",
  "harness",
  "model",
  "client_version",
  "session_reference",
];
const SOURCE_FIELDS = ["type", "title", "locator"];

export const MAX_DOCUMENT_BYTES = 1_000_000;
export const MAX_DOCUMENT_DEPTH = 32;
export const OPTION_COUNT = 3;
export const CARD_WORDS_MIN = 80;
export const CARD_WORDS_MAX = 200;
export const OPTION_RATIO_MAX = 1.35;
export const KEY_LONGEST_MAX = 1 / 3;
export const DRAWABLE_MIN = 3;
/** The most Slides and Sounds on a Card, under the text of a Question, and in a lesson. */
export const CARD_MEDIA_MAX = 3;
export const QUESTION_MEDIA_MAX = 2;
export const LESSON_MEDIA_MAX = 500;
export const SAY_MAX = 300;
/** The most characters in the credit of a quote, and in where it stands in its source. */
export const CREDIT_MAX = 200;
const UNBOUND_REFERENCE =
  /\b(the (second|third|other|above|former|latter)|besides the|other than the|this approach|as mentioned|that same|the previous)\b/i;

/** @typedef {{ severity: "error" | "warning", code: string, path: string, message: string }} Diagnostic */
/**
 * @typedef {{ valid: true, schemaVersion: 1, fingerprint: string, diagnostics: Diagnostic[],
 *   normalizedLesson: import("../lessons/types.d.ts").NormalizedLesson }} AcceptedLesson
 * @typedef {{ valid: false, schemaVersion: 1, fingerprint: null, diagnostics: Diagnostic[],
 *   normalizedLesson: null }} RejectedLesson
 * @typedef {(AcceptedLesson | RejectedLesson) & { sounds?: SoundReading[] }} Resolution
 */
/**
 * What a Sound or a staff says, for the author to compare with what was meant: each voice in note names, and how
 * long it plays.
 * @typedef {{ path: string, voices: string[], seconds: number }} SoundReading
 */
/** Reads the notes of a Sound. It needs a library, so the server hands it over. @typedef {(abc: string) => import("../lessons/tune.js").TuneReading} ReadNotes */

/** @param {unknown} value */
function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : null;
}

/**
 * A non-empty string. As a guard, true proves a string; false proves nothing about the type, and
 * the resolver only reports in that branch.
 * @param {unknown} value
 * @returns {value is string}
 */
function text(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/** @param {unknown} value */
function ownKeys(value) {
  const record = object(value);
  return record ? Object.keys(record) : [];
}

/** @param {Record<string, unknown>} record @param {string} key */
function own(record, key) {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * A UUIDv4 string. RegExp.test coerces its argument, so an array holding one UUID would pass a bare
 * `UUID_V4.test(value)`; the type is checked first.
 * @param {unknown} value
 * @returns {value is string}
 */
function uuid(value) {
  return typeof value === "string" && UUID_V4.test(value);
}

/**
 * The shape the JSON Schema gives an MCQ's `map` and `feedback`: an object of exactly `count`
 * entries, each keyed by a local ID, each value passing `entry`. Membership is checked separately.
 * @param {unknown} value
 * @param {number} count
 * @param {(entry: unknown) => boolean} entry
 */
function shaped(value, count, entry) {
  const record = object(value);
  if (!record) return false;
  const keys = Object.keys(record);
  return (
    keys.length === count &&
    keys.every((key) => localId(key) && entry(record[key]))
  );
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function localId(value) {
  return (
    typeof value === "string" &&
    LOCAL_ID.test(value) &&
    !RESERVED_NAMES.has(value)
  );
}

/** @param {string} paragraphs */
function wordCount(paragraphs) {
  return paragraphs
    .replace(/<[^<>]+>/g, "")
    .trim()
    .split(/\s+/).length;
}

/**
 * Nesting depth of a JSON value, measured without recursion so hostile input cannot
 * overflow the stack. Stops counting once the limit is exceeded.
 * @param {unknown} root
 * @param {number} limit
 */
function exceedsDepth(root, limit) {
  /** @type {Array<{ value: unknown, depth: number }>} */
  const stack = [{ value: root, depth: 1 }];
  while (stack.length) {
    const { value, depth } = /** @type {{ value: unknown, depth: number }} */ (
      stack.pop()
    );
    if (value === null || typeof value !== "object") continue;
    if (depth > limit) return true;
    const children = Array.isArray(value) ? value : Object.values(value);
    for (const child of children) {
      stack.push({ value: child, depth: depth + 1 });
    }
  }
  return false;
}

/** @param {unknown} value @returns {unknown} */
function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue);
  const record = object(value);
  if (!record) return value;
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, sortValue(record[key])]),
  );
}

/** @param {string} input */
async function sha256(input) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** @param {string} path */
function pathSegments(path) {
  return path
    .split("/")
    .slice(1)
    .map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment));
}

/** @param {Diagnostic} a @param {Diagnostic} b */
function compareDiagnostics(a, b) {
  const left = pathSegments(a.path);
  const right = pathSegments(b.path);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const l = left[index];
    const r = right[index];
    if (l === r) continue;
    if (typeof l === "number" && typeof r === "number") return l - r;
    if (typeof l === "number") return -1;
    if (typeof r === "number") return 1;
    return l < r ? -1 : 1;
  }
  if (left.length !== right.length) return left.length - right.length;
  return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
}

/** A collector for diagnostics. */
class Report {
  constructor() {
    /** @type {Diagnostic[]} */
    this.diagnostics = [];
  }
  /** @param {string} code @param {string} path @param {string} message */
  error(code, path, message) {
    this.diagnostics.push({ severity: "error", code, path, message });
  }
  /** @param {string} code @param {string} path @param {string} message */
  warning(code, path, message) {
    this.diagnostics.push({ severity: "warning", code, path, message });
  }
  get failed() {
    return this.diagnostics.some(
      (diagnostic) => diagnostic.severity === "error",
    );
  }
  sorted() {
    return [...this.diagnostics].sort(compareDiagnostics);
  }
}

/**
 * What is wrong with the markup in one authored text, and the fix, or null.
 * @param {unknown} value
 */
function markupMessage(value) {
  if (typeof value !== "string") return null;
  const { refused, unpaired } = markupProblems(value);
  if (refused.length) {
    return `${refused.slice(0, 5).join(" ")} is not allowed here. Use only ${MARKUP_ALLOWED}, spelled exactly so. For a literal < write &lt;, and put a link in sources.`;
  }
  if (unpaired.length) {
    return `${unpaired.slice(0, 5).join(" ")} has no matching tag. Close every tag, the last opened first.`;
  }
  return null;
}

/**
 * @typedef {object} ConceptFacts
 * @property {string} id
 * @property {string} poolId
 * @property {string} path
 * @property {Map<string, string>} options  option ID -> text
 * @property {number} longestOption
 * @property {Map<string, { correctingCardId: string, index: number }>} misconceptions
 * @property {Set<string>} usedMisconceptions
 * @property {Set<string>} cardIds
 * @property {Map<string, number>} cardParagraphs  Card ID -> how many paragraphs it has
 * @property {string} prose
 * @property {number} drawable
 * @property {number} reserved
 */

/**
 * Validate one Concept and record the facts its Questions are checked against.
 * @param {Report} report
 * @param {unknown} raw
 * @param {number} index
 * @param {{ conceptIds: Set<string>, poolIds: Set<string>, cardIds: Set<string>, said: Map<string, string>, quoted: Map<string, string> }} lesson
 * @returns {ConceptFacts}
 */
function resolveConcept(report, raw, index, lesson) {
  const concept = object(raw) ?? {};
  const path = `/concepts/${index}`;
  if (!uuid(concept.id) || lesson.conceptIds.has(concept.id)) {
    report.error(
      "concept.id",
      `${path}/id`,
      "Concept ID must be a unique UUIDv4.",
    );
  } else lesson.conceptIds.add(concept.id);
  if (!text(concept.title)) {
    report.error(
      "concept.title",
      `${path}/title`,
      "Concept title is required.",
    );
  }
  if (concept.statement !== undefined && !text(concept.statement)) {
    report.error(
      "concept.statement",
      `${path}/statement`,
      "Concept statement must be a non-empty string when present.",
    );
  }
  if (!uuid(concept.poolId) || lesson.poolIds.has(concept.poolId)) {
    report.error(
      "pool.id",
      `${path}/poolId`,
      "Pool ID must be a unique UUIDv4.",
    );
  } else lesson.poolIds.add(concept.poolId);

  /** @type {Map<string, string>} */
  const options = new Map();
  const rawOptions = Array.isArray(concept.options) ? concept.options : [];
  if (rawOptions.length !== OPTION_COUNT) {
    report.error(
      "concept.options.count",
      `${path}/options`,
      `A Concept owns exactly ${OPTION_COUNT} shared options; found ${rawOptions.length}.`,
    );
  }
  rawOptions.forEach((rawOption, optionIndex) => {
    const option = object(rawOption) ?? {};
    const optionPath = `${path}/options/${optionIndex}`;
    if (!localId(option.id)) {
      report.error(
        "concept.option.id.invalid",
        `${optionPath}/id`,
        "Option ID must match ^[A-Za-z0-9_-]{1,64}$ and not be a reserved name.",
      );
    } else if (options.has(option.id)) {
      report.error(
        "concept.option.id",
        `${optionPath}/id`,
        "Option ID must be unique in the Concept.",
      );
    }
    if (!text(option.text)) {
      report.error(
        "concept.option.text",
        `${optionPath}/text`,
        "Option text is required.",
      );
    }
    if (localId(option.id) && !options.has(option.id)) {
      options.set(option.id, text(option.text) ? option.text : "");
    }
  });
  const lengths = [...options.values()]
    .map((value) => value.length)
    .filter((length) => length > 0);
  const longestOption = lengths.length ? Math.max(...lengths) : 0;
  const shortestOption = lengths.length ? Math.min(...lengths) : 0;
  if (
    options.size === OPTION_COUNT &&
    shortestOption > 0 &&
    longestOption / shortestOption > OPTION_RATIO_MAX
  ) {
    report.error(
      "concept.options.ratio",
      `${path}/options`,
      `Option length ratio ${(longestOption / shortestOption).toFixed(
        2,
      )} exceeds ${OPTION_RATIO_MAX}; length must not signal the key.`,
    );
  }

  /** @type {Set<string>} */
  const cardIds = new Set();
  /** @type {Map<string, number>} */
  const cardParagraphs = new Map();
  /** @type {string[]} */
  const paragraphs = [];
  const cards = Array.isArray(concept.cards) ? concept.cards : [];
  if (cards.length < 2) {
    report.error(
      "concept.cards.minimum",
      `${path}/cards`,
      "Each Concept needs at least two Cards.",
    );
  }
  cards.forEach((rawCard, cardIndex) => {
    const card = object(rawCard) ?? {};
    const cardPath = `${path}/cards/${cardIndex}`;
    if (!uuid(card.id) || lesson.cardIds.has(card.id)) {
      report.error(
        "card.id",
        `${cardPath}/id`,
        "Card ID must be a unique UUIDv4.",
      );
    } else {
      lesson.cardIds.add(card.id);
      cardIds.add(card.id);
    }
    if (!text(card.heading)) {
      report.error(
        "card.heading",
        `${cardPath}/heading`,
        "Card heading is required.",
      );
    }
    const headingMarkup = markupMessage(card.heading);
    if (headingMarkup) {
      report.error("card.heading.markup", `${cardPath}/heading`, headingMarkup);
    }
    const body =
      Array.isArray(card.body) && card.body.length > 0 && card.body.every(text)
        ? /** @type {string[]} */ (card.body)
        : null;
    if (!body) {
      report.error(
        "card.body.paragraphs",
        `${cardPath}/body`,
        "Card body must be a non-empty array of paragraph strings.",
      );
      return;
    }
    const quoted = lesson.quoted.get(String(card.id)) ?? "";
    paragraphs.push(...body, quoted);
    body.forEach((paragraph, paragraphIndex) => {
      const markup = markupMessage(paragraph);
      if (markup) {
        report.error(
          "card.body.markup",
          `${cardPath}/body/${paragraphIndex}`,
          markup,
        );
      }
    });
    if (uuid(card.id)) cardParagraphs.set(card.id, body.length);
    const said = lesson.said.get(String(card.id)) ?? "";
    // The most is for the author's own words, and the least is for what there is to read.
    const words = wordCount(`${body.join(" ")} ${said}`);
    const read = words + (quoted ? wordCount(quoted) : 0);
    if (read < CARD_WORDS_MIN || words > CARD_WORDS_MAX) {
      report.error(
        "card.words",
        `${cardPath}/body`,
        `Card is ${words} words${
          said ? ", with the sentences on its Slides" : ""
        }${
          quoted ? " and without its quotes" : ""
        }; write ${CARD_WORDS_MIN} to ${CARD_WORDS_MAX}. The literal words of a source go in a quote, which can be long.`,
      );
    }
    if (body.length < 2 && !quoted) {
      report.warning(
        "card.paragraphs.single",
        `${cardPath}/body`,
        "Single-paragraph Card: the clamped corrective view will have nothing to expand.",
      );
    }
  });

  /** @type {Map<string, { correctingCardId: string, index: number }>} */
  const misconceptions = new Map();
  const rawMisconceptions = Array.isArray(concept.misconceptions)
    ? concept.misconceptions
    : [];
  rawMisconceptions.forEach((rawMisconception, misconceptionIndex) => {
    const misconception = object(rawMisconception) ?? {};
    const misconceptionPath = `${path}/misconceptions/${misconceptionIndex}`;
    if (!localId(misconception.id)) {
      report.error(
        "misconception.id.invalid",
        `${misconceptionPath}/id`,
        "Misconception ID must match ^[A-Za-z0-9_-]{1,64}$ and not be a reserved name.",
      );
    } else if (misconceptions.has(misconception.id)) {
      report.error(
        "misconception.id",
        `${misconceptionPath}/id`,
        "Misconception ID must be unique in the Concept.",
      );
    }
    if (!text(misconception.statement)) {
      report.error(
        "misconception.statement",
        `${misconceptionPath}/statement`,
        "Write the misconception statement as the belief itself.",
      );
    }
    if (
      typeof misconception.correctingCardId !== "string" ||
      !cardIds.has(misconception.correctingCardId)
    ) {
      report.error(
        "misconception.card",
        `${misconceptionPath}/correctingCardId`,
        "A misconception must name a Card in the same Concept.",
      );
    }
    if (localId(misconception.id) && !misconceptions.has(misconception.id)) {
      misconceptions.set(misconception.id, {
        correctingCardId: String(misconception.correctingCardId ?? ""),
        index: misconceptionIndex,
      });
    }
  });

  return {
    id: String(concept.id ?? ""),
    poolId: String(concept.poolId ?? ""),
    path,
    options,
    longestOption,
    misconceptions,
    usedMisconceptions: new Set(),
    cardIds,
    cardParagraphs,
    prose: paragraphs.join(" "),
    drawable: 0,
    reserved: 0,
  };
}

/**
 * The one feedback text of a numeric or short Question.
 * @param {Report} report
 * @param {unknown} feedback
 * @param {string} path
 */
function resolveFeedback(report, feedback, path) {
  if (!text(feedback)) {
    report.error("question.feedback", path, "Feedback is required.");
  }
  const markup = markupMessage(feedback);
  if (markup) report.error("question.feedback.markup", path, markup);
}

/**
 * Validate one Question against its Concept. Returns whether the key is the Concept's longest option.
 * @param {Report} report
 * @param {unknown} raw
 * @param {number} index
 * @param {Map<string, ConceptFacts>} concepts  by Concept ID
 * @param {Set<string>} questionIds
 * @returns {{ mcq: boolean, keyLongest: boolean }}
 */
function resolveQuestion(report, raw, index, concepts, questionIds) {
  const question = object(raw) ?? {};
  const path = `/questions/${index}`;
  const result = { mcq: false, keyLongest: false };
  if (!uuid(question.id) || questionIds.has(question.id)) {
    report.error(
      "question.id",
      `${path}/id`,
      "Question ID must be a unique UUIDv4.",
    );
  } else questionIds.add(question.id);
  const concept =
    typeof question.conceptId === "string"
      ? concepts.get(question.conceptId)
      : undefined;
  if (!concept) {
    report.error(
      "question.concept",
      `${path}/conceptId`,
      "Question must reference a Concept in this lesson.",
    );
  }
  if (!concept || question.poolId !== concept.poolId) {
    report.error(
      "question.pool",
      `${path}/poolId`,
      "Question must reference the Pool of its Concept.",
    );
  }
  if (typeof question.type !== "string" || !QUESTION_TYPES.has(question.type)) {
    report.error(
      "question.type",
      `${path}/type`,
      "Question type must be mcq, numeric, or short.",
    );
  }
  if (!text(question.stem)) {
    report.error("question.stem", `${path}/stem`, "Question stem is required.");
  } else if (UNBOUND_REFERENCE.test(question.stem)) {
    report.error(
      "question.stem.unbound",
      `${path}/stem`,
      "Stem contains an unbound reference; it must stand alone with the Cards removed.",
    );
  }
  if (
    question.reserved !== undefined &&
    typeof question.reserved !== "boolean"
  ) {
    report.error(
      "question.reserved",
      `${path}/reserved`,
      "reserved must be a boolean when present.",
    );
  }
  const reserved = question.reserved === true;
  if (concept) {
    if (reserved) concept.reserved++;
    else concept.drawable++;
    if (
      typeof question.correctingCardId !== "string" ||
      !concept.cardIds.has(question.correctingCardId)
    ) {
      report.error(
        "question.correctingCard",
        `${path}/correctingCardId`,
        "Question must reference a correcting Card in its Concept.",
      );
    }
  }

  if (question.type === "mcq") {
    result.mcq = true;
    const options = concept ? concept.options : new Map();
    // Shape first: the JSON Schema's own rule for map and feedback, reported with its own code so
    // schema-catchable problems never hide under the identity codes below.
    if (!shaped(question.map, OPTION_COUNT - 1, localId)) {
      report.error(
        "mcq.map.shape",
        `${path}/map`,
        `map must be an object of exactly ${
          OPTION_COUNT - 1
        } entries whose keys and values are local IDs.`,
      );
    }
    if (!shaped(question.feedback, OPTION_COUNT, text)) {
      report.error(
        "mcq.feedback.shape",
        `${path}/feedback`,
        `feedback must be an object of exactly ${OPTION_COUNT} entries whose keys are local IDs and whose values are non-empty text.`,
      );
    }
    const feedback = object(question.feedback) ?? {};
    const map = object(question.map) ?? {};
    const key = typeof question.key === "string" ? question.key : "";
    const keyKnown = options.has(key);
    if (!keyKnown) {
      report.error(
        "mcq.key",
        `${path}/key`,
        "MCQ key must be one option ID from the Concept's shared option set.",
      );
    } else {
      result.keyLongest =
        concept !== undefined &&
        options.get(key)?.length === concept.longestOption;
    }
    for (const optionId of options.keys()) {
      if (!text(own(feedback, optionId))) {
        report.error(
          "mcq.feedback.missing",
          `${path}/feedback/${optionId}`,
          "Every option needs feedback, including the key.",
        );
      }
      const markup = markupMessage(own(feedback, optionId));
      if (markup) {
        report.error(
          "mcq.feedback.markup",
          `${path}/feedback/${optionId}`,
          markup,
        );
      }
      if (optionId === key) continue;
      const misconceptionId = own(map, optionId);
      if (misconceptionId === undefined) {
        report.error(
          "mcq.map.missing",
          `${path}/map/${optionId}`,
          "Every distractor maps to one misconception in its Concept.",
        );
        continue;
      }
      if (
        typeof misconceptionId !== "string" ||
        !concept?.misconceptions.has(misconceptionId)
      ) {
        report.error(
          "mcq.map.unknown",
          `${path}/map/${optionId}`,
          "The named misconception is not in this Concept.",
        );
        continue;
      }
      concept?.usedMisconceptions.add(misconceptionId);
    }
    for (const optionId of ownKeys(map)) {
      if (!options.has(optionId) || optionId === key) {
        report.error(
          "mcq.map.extra",
          `${path}/map/${optionId}`,
          "map keys must be the Concept's distractor option IDs.",
        );
      }
    }
    for (const optionId of ownKeys(feedback)) {
      if (!options.has(optionId)) {
        report.error(
          "mcq.feedback.extra",
          `${path}/feedback/${optionId}`,
          "feedback keys must be the Concept's option IDs.",
        );
      }
    }
    return result;
  }

  if (question.type === "numeric") {
    if (reserved) {
      report.error(
        "numeric.reserved",
        `${path}/reserved`,
        "A numeric Question is never reserved; the Wrap-up must not hang on an unseen number.",
      );
    }
    if (
      typeof question.answer !== "number" ||
      !Number.isFinite(question.answer)
    ) {
      report.error(
        "numeric.answer",
        `${path}/answer`,
        "Numeric answer must be a finite number.",
      );
    } else if (concept && !concept.prose.includes(String(question.answer))) {
      report.error(
        "numeric.answer.uncovered",
        `${path}/answer`,
        `The answer ${question.answer} appears in no Card of this Concept.`,
      );
    }
    if (question.tolerance === undefined || question.tolerance === 0) {
      report.error(
        "numeric.tolerance.missing",
        `${path}/tolerance`,
        "Numeric Question has no tolerance; set it from the claim, not the decimal.",
      );
    } else if (
      typeof question.tolerance !== "number" ||
      !Number.isFinite(question.tolerance) ||
      question.tolerance < 0
    ) {
      report.error(
        "numeric.tolerance",
        `${path}/tolerance`,
        "Tolerance must be a non-negative number.",
      );
    }
    if (question.unit !== undefined && typeof question.unit !== "string") {
      report.error(
        "numeric.unit",
        `${path}/unit`,
        "Unit must be a string when present.",
      );
    }
    resolveFeedback(report, question.feedback, `${path}/feedback`);
    return result;
  }

  if (question.type === "short") {
    if (!text(question.answer)) {
      report.error(
        "short.answer",
        `${path}/answer`,
        "Short answer requires a canonical answer.",
      );
    }
    if (
      question.aliases !== undefined &&
      !(Array.isArray(question.aliases) && question.aliases.every(text))
    ) {
      report.error(
        "short.aliases",
        `${path}/aliases`,
        "Aliases must be an array of non-empty strings when present.",
      );
    }
    resolveFeedback(report, question.feedback, `${path}/feedback`);
  }
  return result;
}

/**
 * The words on the Slides of each Card, which count toward its length.
 * @param {unknown} media
 * @returns {Map<string, string>}
 */
function saidOnCards(media) {
  /** @type {Map<string, string>} */
  const said = new Map();
  for (const raw of Array.isArray(media) ? media : []) {
    const entry = object(raw);
    const card = object(entry?.at)?.card;
    if (typeof card !== "string") continue;
    const steps = object(entry?.slides)?.steps;
    const words = [
      ...(Array.isArray(steps) ? steps : []).map((step) => object(step)?.say),
      object(entry?.sound)?.say,
    ].filter(text);
    said.set(card, [said.get(card) ?? "", ...words].join(" ").trim());
  }
  return said;
}

/**
 * The words of a quote as the reader sees them, tags left out.
 * @param {unknown} raw
 */
function wordsOfQuote(raw) {
  const parts = object(raw)?.text;
  return (Array.isArray(parts) ? parts : [])
    .filter(quotePart)
    .map(quotedText)
    .join(" ")
    .replace(/<[^<>]+>/g, "");
}

/** The words quoted on each Card. @param {unknown} media @returns {Map<string, string>} */
function quotedOnCards(media) {
  /** @type {Map<string, string>} */
  const quoted = new Map();
  for (const raw of Array.isArray(media) ? media : []) {
    const entry = object(raw);
    const card = object(entry?.at)?.card;
    const words = wordsOfQuote(entry?.quote);
    if (typeof card !== "string" || !words) continue;
    quoted.set(card, `${quoted.get(card) ?? ""} ${words}`.trim());
  }
  return quoted;
}

/** @param {Record<string, unknown>} record @param {string[]} allowed */
function onlyKeys(record, allowed) {
  return Object.keys(record).every((key) => allowed.includes(key));
}

/** @param {unknown} value @param {number[]} range */
function within(value, [least, most]) {
  return typeof value === "number" && value >= least && value <= most;
}

/**
 * What the places in `media` are checked against.
 * @typedef {object} Places
 * @property {Map<string, number>} cards  Card ID -> how many paragraphs it has
 * @property {Map<string, QuestionFacts>} questions  by Question ID
 * @property {Map<string, ConceptFacts>} concepts  by Concept ID
 * @property {number} sources  How many sources the lesson names
 */

/**
 * @typedef {object} QuestionFacts
 * @property {ConceptFacts | undefined} concept
 * @property {boolean} mcq
 * @property {string[]} right  Every accepted answer, in words
 * @property {string | null} optionKey  The place of its right option, for an MCQ
 */

/** @param {Record<string, unknown>} question @param {ConceptFacts | undefined} concept @returns {QuestionFacts} */
function questionFacts(question, concept) {
  const mcq = question.type === "mcq";
  const aliases = Array.isArray(question.aliases) ? question.aliases : [];
  const right = mcq
    ? [concept?.options.get(String(question.key)) ?? ""]
    : [question.answer, ...aliases].map(String);
  const optionKey = mcq ? `${question.conceptId} ${question.key}` : null;
  return { concept, mcq, right: right.filter(text), optionKey };
}

/** Whether `words` holds one of the answers as whole words. @param {string} words @param {string[]} answers */
function tells(words, answers) {
  /** @param {string} value */
  const plain = (value) =>
    ` ${value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{S}]+/gu, " ")
      .trim()} `;
  const said = plain(words);
  return answers.some((answer) => {
    const whole = plain(answer);
    return whole.trim() !== "" && said.includes(whole);
  });
}

/** Everything a set of Slides says in words. @param {unknown} raw */
function wordsOfSlides(raw) {
  const slides = object(raw);
  const steps = Array.isArray(slides?.steps) ? slides.steps.map(object) : [];
  const said = steps.flatMap((step) => [
    step?.say,
    step?.alt,
    text(step?.abc) ? tuneWords(step.abc) : "",
  ]);
  const drawn = text(slides?.svg) ? drawingWords(slides.svg) : "";
  return [...said, drawn].filter(text).join(" . ");
}

/**
 * The place an entry names: a key that is the same for two entries at one place, the most that may
 * stand there, and whether its slides need a sentence. Null when `at` has no known shape.
 * @param {Report} report
 * @param {unknown} raw
 * @param {string} path
 * @param {Places} places
 */
function resolvePlace(report, raw, path, { cards, questions, concepts }) {
  const at = object(raw) ?? {};
  const shape = Object.keys(at).sort().join(" ");
  if (
    shape === "after card" &&
    uuid(at.card) &&
    typeof at.after === "number" &&
    Number.isInteger(at.after) &&
    at.after >= 0
  ) {
    const paragraphs = cards.get(at.card);
    if (paragraphs === undefined) {
      report.error(
        "media.at.card",
        `${path}/card`,
        "No Card in this lesson has this ID.",
      );
    } else if (at.after > paragraphs) {
      report.error(
        "media.at.after",
        `${path}/after`,
        `The Card has ${paragraphs} paragraphs, so after is 0 to ${paragraphs}.`,
      );
    }
    return { key: at.card, most: CARD_MEDIA_MAX, kind: "card" };
  }
  if (
    (shape === "question" ||
      (shape === "feedback question" &&
        (at.feedback === true || localId(at.feedback)))) &&
    uuid(at.question)
  ) {
    const question = questions.get(at.question);
    if (!question) {
      report.error(
        "media.at.question",
        `${path}/question`,
        "No Question in this lesson has this ID.",
      );
    }
    if (shape === "question") {
      return { key: at.question, most: QUESTION_MEDIA_MAX, kind: "question" };
    }
    const { feedback } = at;
    const known =
      feedback === true
        ? !question?.mcq
        : question?.mcq && question.concept?.options.has(String(feedback));
    if (question && !known) {
      report.error(
        "media.at.feedback",
        `${path}/feedback`,
        question.mcq
          ? "An MCQ has one feedback for each option: name the option's ID."
          : "This Question has one feedback: write true.",
      );
    }
    return { key: `${at.question} ${feedback}`, most: 1, kind: "feedback" };
  }
  if (shape === "concept option" && uuid(at.concept) && localId(at.option)) {
    if (!concepts.get(at.concept)?.options.has(at.option)) {
      report.error(
        "media.at.option",
        `${path}/option`,
        "No Concept in this lesson has this ID with an option of this ID.",
      );
    }
    return { key: `${at.concept} ${at.option}`, most: 1, kind: "option" };
  }
  report.error(
    "media.at",
    path,
    "at is one of { card, after }, { question }, { question, feedback } and { concept, option }. after is the number of paragraphs above it, 0 for the top. feedback is the option's ID, or true for a numeric or short Question.",
  );
  return null;
}

/**
 * Validate the list of what stands between the words of a lesson. An entry with a property that is not
 * in the contract is refused, because nobody would miss a picture that is silently left out.
 * @param {Report} report
 * @param {unknown} media
 * @param {Places} places
 * @param {ReadNotes} [readNotes]
 * @returns {SoundReading[]}
 */
function resolveMedia(report, media, places, readNotes) {
  /** @type {SoundReading[]} */
  const sounds = [];
  if (media === undefined) return sounds;
  if (!Array.isArray(media) || media.length > LESSON_MEDIA_MAX) {
    report.error(
      "media.list",
      "/media",
      `media must be an array of at most ${LESSON_MEDIA_MAX} entries.`,
    );
    return sounds;
  }
  /** @type {Map<string, number>} */
  const counts = new Map();
  /** Concept ID and component -> the options that have one, and its first entry. @type {Map<string, { options: Set<unknown>, path: string }>} */
  const shown = new Map();
  /** The notes of a Sound at a place, as pitches in order. @type {Map<string, { played: string, path: string }[]>} */
  const heard = new Map();
  media.forEach((raw, index) => {
    const path = `/media/${index}`;
    const entry = object(raw);
    const component =
      entry && "quote" in entry
        ? "quote"
        : entry && "sound" in entry
          ? "sound"
          : "slides";
    if (
      !entry ||
      !onlyKeys(entry, ["at", component]) ||
      !(component in entry)
    ) {
      report.error(
        "media.entry",
        path,
        "An entry has at, which says where it shows, and one of slides, sound and quote, and nothing else.",
      );
      return;
    }
    const place = resolvePlace(report, entry.at, `${path}/at`, places);
    const at = object(entry.at) ?? {};
    if (component === "quote") {
      if (place && place.kind !== "card") {
        report.error(
          "quote.place",
          `${path}/at`,
          "A quote stands on a Card: { card, after }.",
        );
      }
      resolveQuote(report, entry.quote, `${path}/quote`, places.sources);
      return;
    }
    if (place) {
      const count = (counts.get(place.key) ?? 0) + 1;
      counts.set(place.key, count);
      if (count > place.most) {
        report.error(
          "media.limit",
          path,
          `This place has at most ${place.most} Slides and Sounds together: ${CARD_MEDIA_MAX} on a Card, ${QUESTION_MEDIA_MAX} in a Question, and 1 in a feedback or an option.`,
        );
      }
    }
    const within = `${path}/${component}`;
    if (component === "slides") {
      sounds.push(
        ...resolveSlides(report, entry.slides, within, place?.kind, readNotes),
      );
    } else {
      const reading = resolveSound(
        report,
        entry.sound,
        within,
        place?.kind,
        readNotes,
      );
      if (reading) {
        sounds.push(soundReading(within, reading));
        if (place) {
          const played = reading.notes.map(({ pitch }) => pitch).join(" ");
          const before = heard.get(place.key) ?? [];
          heard.set(place.key, [...before, { played, path }]);
        }
      }
    }
    if (!readNotes && (component === "sound" || !drawn(entry.slides))) {
      report.warning(
        "sound.unread",
        path,
        "The notes are not read here. Send the document to POST /api/v1/lesson-resolutions, which checks the bars and lists the notes it found.",
      );
    }
    const words =
      component === "slides"
        ? wordsOfSlides(entry.slides)
        : wordsOfSound(entry.sound);
    if (place?.kind === "question") {
      const right = places.questions.get(String(at.question))?.right ?? [];
      warnTold(report, words, right, path);
    }
    if (place?.kind === "option") {
      const concept = places.concepts.get(String(at.concept));
      warnTold(report, words, [...(concept?.options.values() ?? [])], path);
      const key = `${at.concept} ${component}`;
      const seen = shown.get(key);
      if (seen) seen.options.add(at.option);
      else shown.set(key, { options: new Set([at.option]), path });
    }
  });
  for (const { options, path } of shown.values()) {
    if (options.size < OPTION_COUNT) {
      report.error(
        "media.option.some",
        path,
        `${options.size} of the ${OPTION_COUNT} options of this Concept have this. Give all of them a picture, all of them a Sound, or none anything, or it points at an answer.`,
      );
    }
  }
  for (const [id, { optionKey }] of places.questions) {
    if (!optionKey) continue;
    const [right] = heard.get(optionKey) ?? [];
    for (const { played, path } of heard.get(id) ?? []) {
      if (right && right.played === played) {
        report.warning(
          "media.answer",
          path,
          "The Question plays the same notes as its right option, so the learner only has to compare. Leave it when that is the task.",
        );
      }
    }
  }
  return sounds;
}

/**
 * Literal words of a source on a Card. Nobody can check here that they are literal: the author says so
 * by putting them in a quote, and the reader sees them under the name of the source.
 * @param {Report} report
 * @param {unknown} raw
 * @param {string} path
 * @param {number} sources  How many the lesson names
 */
function resolveQuote(report, raw, path, sources) {
  const quote = object(raw);
  if (!quote || !onlyKeys(quote, ["source", "by", "where", "text"])) {
    report.error(
      "quote.shape",
      path,
      "quote is { source, by, where, text } and nothing else.",
    );
    return;
  }
  const { source, by, where, text: parts } = quote;
  if (
    typeof source !== "number" ||
    !Number.isInteger(source) ||
    source < 0 ||
    source >= sources
  ) {
    report.error(
      "quote.source",
      `${path}/source`,
      `source is the place of the source in the list sources, 0 for the first. The list has ${sources}.`,
    );
  }
  if (!text(by) || by.length > CREDIT_MAX) {
    report.error(
      "quote.by",
      `${path}/by`,
      `by names who wrote the words: the authors, or the organization behind them, 1 to ${CREDIT_MAX} characters.`,
    );
  }
  if (!text(where) || where.length > CREDIT_MAX) {
    report.error(
      "quote.where",
      `${path}/where`,
      `where says where in the source the words are, such as "Section 3.1, page 10", 1 to ${CREDIT_MAX} characters.`,
    );
  }
  if (!Array.isArray(parts) || !parts.length || !parts.every(quotePart)) {
    report.error(
      "quote.text",
      `${path}/text`,
      'text is a list of parts: a string for a paragraph, { "formula": [["left", "= right"], ["", "= next"]] } for a displayed formula, its rows and in each the pieces that stand under each other, or { "lines": "..." } for code whose lines and spaces have to stay.',
    );
    return;
  }
  parts.forEach((part, index) => {
    // Each piece of a formula is on the page by itself, so it closes its own tags.
    const pieces =
      typeof part === "object" && "formula" in part
        ? part.formula.flat()
        : [quotedText(part)];
    const [markup] = pieces.map(markupMessage).filter((one) => one !== null);
    if (markup) {
      report.error("quote.text.markup", `${path}/text/${index}`, markup);
    }
  });
}

/** @param {unknown} part @returns {part is import("../lessons/types.d.ts").Quote["text"][number]} */
function quotePart(part) {
  const block = object(part);
  if (!block) return text(part);
  if (onlyKeys(block, ["lines"])) return text(block.lines);
  return (
    onlyKeys(block, ["formula"]) &&
    Array.isArray(block.formula) &&
    block.formula.length > 0 &&
    block.formula.every(
      (row) =>
        Array.isArray(row) &&
        row.some(text) &&
        row.every((piece) => typeof piece === "string"),
    )
  );
}

/** The words of a Sound that show before the answer. With staff after, none do. @param {unknown} raw */
function wordsOfSound(raw) {
  const sound = object(raw);
  if (sound?.staff === "after") return "";
  const onStaff =
    sound?.staff === "shown" && text(sound.abc) ? tuneWords(sound.abc) : "";
  return [sound?.say, onStaff].filter(text).join(" . ");
}

/**
 * @param {Report} report
 * @param {unknown} raw
 * @param {string} path
 * @param {string} [kind]  Where it stands: card, question, feedback or option
 * @param {ReadNotes} [readNotes]
 */
function resolveSound(report, raw, path, kind, readNotes) {
  const sound = object(raw);
  if (!sound || !onlyKeys(sound, ["abc", "say", "staff"])) {
    report.error(
      "sound.shape",
      path,
      "A Sound has abc, which holds its notes, and can have say and staff, and nothing else.",
    );
    return null;
  }
  const { abc, say, staff } = sound;
  if (
    staff !== undefined &&
    staff !== "shown" &&
    !(staff === "after" && kind === "question")
  ) {
    report.error(
      "sound.staff",
      `${path}/staff`,
      'staff is "shown", or in a Question "after", which shows it once the learner has answered. Without staff there is only the button.',
    );
  }
  if (say !== undefined && (!text(say) || say.length > SAY_MAX)) {
    report.error(
      "sound.say",
      `${path}/say`,
      `say is the sentence under the button, 1 to ${SAY_MAX} characters. It can be left out.`,
    );
  }
  const { wrong, reading } = resolveNotes(abc, readNotes);
  if (wrong) report.error("sound.abc", `${path}/abc`, wrong);
  return reading;
}

/** @param {string} path @param {import("../lessons/tune.js").TuneReading} reading @returns {SoundReading} */
function soundReading(path, { voices, seconds }) {
  return { path, voices, seconds: Math.round(seconds * 10) / 10 };
}

/**
 * Notes as ABC text, in a Sound or on a slide: what is wrong with them, or null, and what they say.
 * @param {unknown} abc
 * @param {ReadNotes} [readNotes]
 */
function resolveNotes(abc, readNotes) {
  if (!text(abc))
    return { wrong: "abc is the notes as ABC text.", reading: null };
  const reading = readNotes?.(abc);
  const problems = reading?.problems ?? tuneProblems(abc);
  return {
    wrong: problems.length ? problems.slice(0, 5).join(" ") : null,
    reading: reading?.voices.length ? reading : null,
  };
}

/**
 * Words that show before the answer and name it. Only a warning: a word can be there for a good
 * reason, such as the letter C on a keyboard.
 * @param {Report} report
 * @param {string} words
 * @param {string[]} answers
 * @param {string} path
 */
function warnTold(report, words, answers, path) {
  if (!tells(words, answers)) return;
  report.warning(
    "media.answer",
    path,
    "Words here show before the learner answers, and they name an answer. Say it without them, unless the word is part of the question.",
  );
}

/** Whether Slides are of a drawing, and not of staves. @param {unknown} raw */
function drawn(raw) {
  const slides = object(raw);
  return !slides || "svg" in slides || "box" in slides;
}

/**
 * @param {Report} report
 * @param {unknown} raw
 * @param {string} path
 * @param {string} [kind]  Where they stand: card, question, feedback or option
 * @param {ReadNotes} [readNotes]
 * @returns {SoundReading[]}  What was read on the staves
 */
function resolveSlides(report, raw, path, kind, readNotes) {
  const slides = object(raw);
  const staves = !!slides && !("svg" in slides) && !("box" in slides);
  if (
    !slides ||
    !onlyKeys(slides, staves ? ["steps"] : ["box", "svg", "steps"])
  ) {
    report.error(
      "slides.shape",
      path,
      "slides is { box, svg, steps } for a drawing, or { steps } for staves, and nothing else.",
    );
    return [];
  }
  const ids = staves ? null : resolveDrawing(report, slides, path);
  const { steps } = slides;
  if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS) {
    report.error(
      "slides.steps",
      `${path}/steps`,
      `steps is a list of 1 to ${MAX_STEPS} slides. One slide is one picture.`,
    );
    return [];
  }
  if (kind === "option" && steps.length > 1) {
    report.error(
      "media.option.single",
      `${path}/steps`,
      "An option shows one picture, so it has one slide.",
    );
  }
  const own = staves ? "abc" : "do";
  return steps.flatMap((raw, index) => {
    const step = object(raw);
    const stepPath = `${path}/steps/${index}`;
    if (!step || !onlyKeys(step, ["say", "alt", own])) {
      report.error(
        "slides.step",
        stepPath,
        staves
          ? "Without svg and box, a slide is a staff: { say, abc }, or { alt, abc } in a Question or an option, and nothing else."
          : "A slide is { say, do }, or { alt, do } in a Question or an option, and nothing else. do can be left out.",
      );
      return [];
    }
    resolveSlideWords(report, step, stepPath, kind);
    if (!staves) {
      resolveChanges(report, step.do, `${stepPath}/do`, ids);
      return [];
    }
    const { wrong, reading } = resolveNotes(step.abc, readNotes);
    if (wrong) report.error("slides.step.abc", `${stepPath}/abc`, wrong);
    return reading ? soundReading(stepPath, reading) : [];
  });
}

/**
 * The size and the drawing of a set of Slides. Returns the IDs of its parts, or null when it has no
 * drawing to name parts of.
 * @param {Report} report
 * @param {Record<string, unknown>} slides
 * @param {string} path
 */
function resolveDrawing(report, { box, svg }, path) {
  if (
    !Array.isArray(box) ||
    box.length !== 2 ||
    !within(box[0], BOX.width) ||
    !within(box[1], BOX.height)
  ) {
    report.error(
      "slides.box",
      `${path}/box`,
      `box is [width, height]: a width of ${BOX.width.join(" to ")} and a height of ${BOX.height.join(" to ")}. 320 wide fits a phone.`,
    );
  }
  if (!text(svg) || svg.length > DRAWING_CHARACTERS) {
    report.error(
      "slides.svg",
      `${path}/svg`,
      `svg is the drawing as text, 1 to ${DRAWING_CHARACTERS} characters.`,
    );
    return null;
  }
  const { ids, problems } = readDrawing(svg);
  if (problems.length) {
    report.error(
      "slides.svg.drawing",
      `${path}/svg`,
      problems.slice(0, 5).join(" "),
    );
  }
  return ids;
}

/**
 * The sentence of a slide, or what a screen reader says in its place.
 * @param {Report} report
 * @param {Record<string, unknown>} step
 * @param {string} path
 * @param {string} [kind]
 */
function resolveSlideWords(report, { say, alt }, path, kind) {
  const spoken = kind === "question" || kind === "option";
  const words = alt === undefined ? say : alt;
  if (alt !== undefined && (say !== undefined || !spoken)) {
    report.error(
      "slides.step.alt",
      `${path}/alt`,
      "alt is what a screen reader says for a picture without a sentence. It stands in place of say, and only in a Question or an option.",
    );
  } else if (!text(words) || words.length > SAY_MAX) {
    report.error(
      "slides.step.say",
      path,
      `say is the sentence under the picture, 1 to ${SAY_MAX} characters.${
        spoken
          ? " When the learner should not read one, write alt instead, for a screen reader."
          : ""
      }`,
    );
  }
}

/**
 * What changes on a slide of a drawing.
 * @param {Report} report
 * @param {unknown} changes
 * @param {string} path
 * @param {Set<string> | null} ids  The parts of the drawing, when it could be read
 */
function resolveChanges(report, changes, path, ids) {
  if (changes === undefined) return;
  if (!Array.isArray(changes) || changes.length > MAX_CHANGES) {
    report.error(
      "slides.step.do",
      path,
      `do is a list of at most ${MAX_CHANGES} changes.`,
    );
    return;
  }
  changes.forEach((change, index) => {
    if (!isChange(change)) {
      report.error(
        "slides.change",
        `${path}/${index}`,
        `A change names a part with id and has one or more of ${CHANGES_ALLOWED}. show and hide are true, move is [x, y], turn is [degrees, x, y] and scale is [factor, x, y], both around the point x, y, and a color is none or one of ${DRAWING_COLORS.join(", ")}.`,
      );
    } else if (ids && !ids.has(change.id)) {
      report.error(
        "slides.change.part",
        `${path}/${index}/id`,
        `No part of the drawing has the ID ${change.id}. ${
          ids.size
            ? `It has ${[...ids].slice(0, 20).join(", ")}.`
            : "Give the part an id attribute."
        }`,
      );
    }
  });
}

/** @param {import("../lessons/types.d.ts").MediaInput} entry @returns {import("../lessons/types.d.ts").Media} */
function normalizeMedia(entry) {
  const at = { ...entry.at };
  if ("sound" in entry) {
    const { abc, say, staff } = entry.sound;
    return {
      at,
      sound: {
        abc: tidyNotes(abc),
        ...(say && { say: say.trim() }),
        ...(staff && { staff }),
      },
    };
  }
  if ("quote" in entry) {
    const { source, by, where, text: parts } = entry.quote;
    return {
      at: entry.at,
      quote: {
        source,
        by: by.trim(),
        where: where.trim(),
        text: parts.map((part) => {
          if (typeof part === "string") return tidyNotes(part);
          if ("lines" in part) return { lines: tidyLines(part.lines) };
          const rows = part.formula;
          return { formula: rows.map((row) => row.map((one) => one.trim())) };
        }),
      },
    };
  }
  const { slides } = entry;
  /** @param {{ say: string } | { alt: string }} step */
  const words = (step) =>
    "say" in step ? { say: step.say.trim() } : { alt: step.alt.trim() };
  if (!("svg" in slides)) {
    const steps = slides.steps.map((step) => ({
      ...words(step),
      abc: tidyNotes(step.abc),
    }));
    return { at, slides: { steps } };
  }
  return {
    at,
    slides: {
      box: slides.box,
      svg: slides.svg.trim(),
      steps: slides.steps.map((step) =>
        step.do?.length ? { ...words(step), do: step.do } : words(step),
      ),
    },
  };
}

/** Text without the spaces around its lines. @param {string} value */
function tidyNotes(value) {
  return value
    .trim()
    .split(/\s*\r?\n\s*/)
    .join("\n");
}

/** Lines as they are, without what nobody sees: spaces at their end and empty lines around them. @param {string} value */
function tidyLines(value) {
  return value
    .replaceAll("\r\n", "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+|\n+$/g, "");
}

/** @param {import("../lessons/types.d.ts").ConceptInput} concept */
function normalizeConcept(concept) {
  const normalized = {
    id: concept.id,
    title: concept.title.trim(),
    poolId: concept.poolId,
    options: concept.options.map((option) => ({
      id: option.id,
      text: option.text.trim(),
    })),
    misconceptions: (concept.misconceptions ?? []).map((misconception) => ({
      id: misconception.id,
      statement: misconception.statement.trim(),
      correctingCardId: misconception.correctingCardId,
    })),
    cards: concept.cards.map((card) => ({
      id: card.id,
      heading: card.heading.trim(),
      body: card.body.map((paragraph) => paragraph.trim()),
    })),
  };
  if (concept.statement !== undefined) {
    return { ...normalized, statement: concept.statement.trim() };
  }
  return normalized;
}

/**
 * @param {import("../lessons/types.d.ts").QuestionInput} question
 * @returns {import("../lessons/types.d.ts").Question}
 */
function normalizeQuestion(question) {
  const base = {
    id: question.id,
    conceptId: question.conceptId,
    poolId: question.poolId,
    type: question.type,
    reserved: question.reserved === true,
    stem: question.stem.trim(),
    correctingCardId: question.correctingCardId,
  };
  // Each branch restates `type` as its literal. The key is already in `base`, so its position in
  // the normalized object, and so the stored JSON, does not move.
  if (question.type === "mcq") {
    const feedback = Object.fromEntries(
      Object.keys(question.feedback)
        .sort()
        .map((id) => [id, String(question.feedback[id]).trim()]),
    );
    const authoredMap = question.map ?? {};
    const map = Object.fromEntries(
      Object.keys(authoredMap)
        .sort()
        .map((id) => [id, authoredMap[id]]),
    );
    return { ...base, type: question.type, key: question.key, map, feedback };
  }
  if (question.type === "numeric") {
    const numeric = {
      ...base,
      type: question.type,
      // Validation refuses a reserved numeric Question (numeric.reserved).
      reserved: /** @type {false} */ (false),
      answer: question.answer,
      tolerance: question.tolerance,
      feedback: question.feedback.trim(),
    };
    if (question.unit !== undefined) return { ...numeric, unit: question.unit };
    return numeric;
  }
  return {
    ...base,
    type: question.type,
    answer: question.answer.trim(),
    aliases: (question.aliases ?? []).map((alias) => alias.trim()),
    feedback: question.feedback.trim(),
  };
}

/** @param {import("../lessons/types.d.ts").SourceInput} source */
function normalizeSource(source) {
  return {
    type: source.type.trim(),
    title: source.title.trim(),
    locator: source.locator.trim(),
    capturedText:
      typeof source.capturedText === "string" ? source.capturedText : null,
  };
}

/**
 * @param {Report} report
 * @param {Diagnostic[]} diagnostics
 * @returns {RejectedLesson}
 */
function rejected(report, diagnostics = report.sorted()) {
  return {
    valid: false,
    schemaVersion: 1,
    fingerprint: null,
    diagnostics,
    normalizedLesson: null,
  };
}

/**
 * Resolve one JSON lesson document without persistence or outside services.
 * @param {unknown} input
 * @param {ReadNotes} [readNotes]  Without it, the notes of a Sound bring a warning that says so
 * @returns {Promise<Resolution>}
 */
export async function resolveLesson(input, readNotes) {
  const report = new Report();
  const source = object(input);
  if (!source) {
    report.error(
      "document.object",
      "",
      "The lesson document must be a JSON object.",
    );
    return rejected(report);
  }
  if (exceedsDepth(source, MAX_DOCUMENT_DEPTH)) {
    report.error(
      "document.nesting",
      "",
      `The lesson document nests deeper than ${MAX_DOCUMENT_DEPTH} levels.`,
    );
    return rejected(report);
  }
  const bytes = new TextEncoder().encode(JSON.stringify(source)).byteLength;
  if (bytes > MAX_DOCUMENT_BYTES) {
    report.error(
      "document.size",
      "",
      `The lesson document is ${bytes} bytes; the limit is ${MAX_DOCUMENT_BYTES}.`,
    );
    return rejected(report);
  }

  // The published JSON Schema requires `schema`; `schemaVersion` alone does not name the contract.
  if (source.schema !== "lesson/v1") {
    report.error("schema.unsupported", "/schema", "Use schema lesson/v1.");
  }
  if (!text(source.title)) {
    report.error("title.required", "/title", "Title is required.");
  }
  if (!text(source.assumedKnowledge)) {
    report.error(
      "assumedKnowledge.required",
      "/assumedKnowledge",
      "Assumed knowledge is required.",
    );
  }

  const concepts = Array.isArray(source.concepts) ? source.concepts : [];
  const questions = Array.isArray(source.questions) ? source.questions : [];
  const sources = Array.isArray(source.sources) ? source.sources : [];
  if (!concepts.length) {
    report.error(
      "concepts.required",
      "/concepts",
      "At least one Concept is required.",
    );
  }
  if (!sources.length) {
    report.error(
      "sources.required",
      "/sources",
      "At least one structured source is required.",
    );
  }

  const lessonIds = {
    conceptIds: new Set(),
    poolIds: new Set(),
    cardIds: new Set(),
    said: saidOnCards(source.media),
    quoted: quotedOnCards(source.media),
  };
  /** @type {Map<string, ConceptFacts>} */
  const byConcept = new Map();
  /** @type {ConceptFacts[]} */
  const facts = [];
  concepts.forEach((raw, index) => {
    const concept = resolveConcept(report, raw, index, lessonIds);
    facts.push(concept);
    if (concept.id && !byConcept.has(concept.id)) {
      byConcept.set(concept.id, concept);
    }
  });

  const questionIds = new Set();
  /** @type {Map<string, QuestionFacts>} */
  const byQuestion = new Map();
  let mcqCount = 0;
  let keyLongestCount = 0;
  questions.forEach((raw, index) => {
    const result = resolveQuestion(report, raw, index, byConcept, questionIds);
    if (result.mcq) mcqCount++;
    if (result.keyLongest) keyLongestCount++;
    const question = object(raw);
    if (question && typeof question.id === "string") {
      const concept = byConcept.get(String(question.conceptId));
      byQuestion.set(question.id, questionFacts(question, concept));
    }
  });
  if (mcqCount > 0 && keyLongestCount / mcqCount > KEY_LONGEST_MAX) {
    report.error(
      "lesson.key.longest",
      "/concepts",
      `The key is the longest option in ${keyLongestCount} of ${mcqCount} MCQs, above one third; length signals the answer.`,
    );
  }

  for (const concept of facts) {
    if (concept.reserved < 1) {
      report.error(
        "pool.reserved.missing",
        `${concept.path}/poolId`,
        "Each Pool marks at least one Question reserved for the Wrap-up.",
      );
    }
    if (concept.drawable < DRAWABLE_MIN) {
      report.error(
        "pool.drawable.minimum",
        `${concept.path}/poolId`,
        `The Pool has ${concept.drawable} drawable Questions; the Check needs ${DRAWABLE_MIN} (one ask plus two re-asks).`,
      );
    }
    for (const [misconceptionId, misconception] of concept.misconceptions) {
      if (!concept.usedMisconceptions.has(misconceptionId)) {
        report.error(
          "misconception.unused",
          `${concept.path}/misconceptions/${misconception.index}`,
          "No option in this Concept maps to this misconception.",
        );
      }
    }
  }

  const sounds = resolveMedia(
    report,
    source.media,
    {
      cards: new Map(
        facts.flatMap(({ cardParagraphs }) => [...cardParagraphs]),
      ),
      questions: byQuestion,
      concepts: byConcept,
      sources: sources.length,
    },
    readNotes,
  );
  /** Absent when no Sound was read, so other lessons get the reply they always got. */
  const read = sounds.length ? { sounds } : {};

  sources.forEach((raw, index) => {
    const record = object(raw) ?? {};
    const path = `/sources/${index}`;
    for (const field of SOURCE_FIELDS) {
      if (!text(record[field])) {
        report.error(
          `source.${field}`,
          `${path}/${field}`,
          `Source ${field} is required.`,
        );
      }
    }
    if (
      record.capturedText !== undefined &&
      record.capturedText !== null &&
      typeof record.capturedText !== "string"
    ) {
      report.error(
        "source.capturedText",
        `${path}/capturedText`,
        "capturedText must be a string or null.",
      );
    }
  });

  const provenance = object(source.provenance);
  if (
    !provenance ||
    typeof provenance.status !== "string" ||
    !["provided", "declined"].includes(provenance.status)
  ) {
    report.error(
      "provenance.required",
      "/provenance",
      "Provide provenance metadata or set status to declined.",
    );
  } else if (provenance.status === "provided") {
    for (const field of PROVENANCE_FIELDS) {
      if (!text(provenance[field])) {
        report.error(
          `provenance.${field}`,
          `/provenance/${field}`,
          `${field} is required; use unknown when unavailable.`,
        );
      }
    }
  }

  const diagnostics = report.sorted();
  if (report.failed || !provenance) {
    return { ...rejected(report, diagnostics), ...read };
  }

  // Every check above passed, so the document has the authored shape; normalization reads it as that.
  const valid = /** @type {import("../lessons/types.d.ts").LessonInput} */ (
    /** @type {unknown} */ (source)
  );
  const authoredProvenance = valid.provenance;
  /** @type {import("../lessons/types.d.ts").Provenance} */
  const normalizedProvenance =
    authoredProvenance.status === "declined"
      ? { status: "declined" }
      : /** @type {import("../lessons/types.d.ts").Provenance} */ (
          Object.fromEntries([
            ["status", "provided"],
            // PROVENANCE_FIELDS are the schema's provided-provenance fields; validation required each.
            ...PROVENANCE_FIELDS.map((field) => [
              field,
              authoredProvenance[
                /** @type {keyof typeof authoredProvenance} */ (field)
              ].trim(),
            ]),
          ])
        );
  /** @type {import("../lessons/types.d.ts").NormalizedLesson} */
  const normalizedLesson = {
    schemaVersion: 1,
    title: valid.title.trim(),
    assumedKnowledge: valid.assumedKnowledge.trim(),
    concepts: concepts.map((concept) =>
      normalizeConcept(
        /** @type {import("../lessons/types.d.ts").ConceptInput} */ (concept),
      ),
    ),
    questions: questions.map((question) =>
      normalizeQuestion(
        /** @type {import("../lessons/types.d.ts").QuestionInput} */ (question),
      ),
    ),
    sources: sources.map((record) =>
      normalizeSource(
        /** @type {import("../lessons/types.d.ts").SourceInput} */ (record),
      ),
    ),
    provenance: normalizedProvenance,
  };
  // Without media the key is absent, so a lesson from before it keeps its fingerprint.
  if (valid.media?.length) {
    normalizedLesson.media = valid.media.map(normalizeMedia);
  }
  const { provenance: _ignored, ...fingerprintInput } = normalizedLesson;
  const fingerprint = `sha256:${await sha256(
    JSON.stringify(sortValue(fingerprintInput)),
  )}`;
  return {
    valid: true,
    schemaVersion: 1,
    fingerprint,
    diagnostics,
    normalizedLesson,
    ...read,
  };
}

/**
 * The lesson/v1 contract. It is the one definition of the document's structure: the lesson types
 * in src/shared/lessons/types.d.ts are derived from it, so it keeps its literal types.
 */
export const lessonSchema = /** @type {const} */ ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://learn.joshhale.me/api/v1/schemas/lesson/v1",
  title: "learn.joshhale.me lesson/v1",
  description:
    "One lesson document authored by an external agent. This schema is necessary but not sufficient: it fixes shapes, counts and patterns. Rules that span items (option IDs named by MCQ keys and maps, Card membership, word counts, option-length ratio, the lesson-wide key-length rule, numeric answers covered by Cards, three drawable Questions and one reserved Question per Pool, what a drawing may hold and the parts its slides change, the source of a quote, and the notes of a Sound) are checked by the resolver at POST /api/v1/lesson-resolutions and by the downloadable validator. Every rule has a diagnostic code listed at /api/v1/diagnostics.",
  type: "object",
  additionalProperties: false,
  required: [
    "schema",
    "title",
    "assumedKnowledge",
    "concepts",
    "questions",
    "sources",
    "provenance",
  ],
  properties: {
    schema: {
      const: "lesson/v1",
      description: "The lesson schema version. Independent of the API version.",
    },
    schemaVersion: {
      const: 1,
      description:
        "Optional numeric alias of schema; the resolver accepts either.",
    },
    title: {
      type: "string",
      minLength: 1,
      description: "The lesson title shown on the shelf.",
    },
    assumedKnowledge: {
      type: "string",
      minLength: 1,
      description: "One sentence naming what the learner already knows.",
    },
    concepts: {
      type: "array",
      minItems: 1,
      items: { $ref: "#/$defs/concept" },
      description:
        "Concepts in teaching order. Each owns its Cards, shared option set, misconceptions and one Pool ID.",
    },
    questions: {
      type: "array",
      minItems: 4,
      items: { $ref: "#/$defs/question" },
      description:
        "All Questions, top level, each naming its Concept and that Concept's Pool. Every Pool needs at least three drawable Questions and one reserved Question.",
    },
    sources: {
      type: "array",
      minItems: 1,
      items: { $ref: "#/$defs/source" },
      description: "Structured sources the lesson was authored from.",
    },
    media: {
      type: "array",
      maxItems: LESSON_MEDIA_MAX,
      items: { $ref: "#/$defs/media" },
      description: `Optional. Slides, Sounds and quotes, each with its place: between the paragraphs of a Card, in a Question, under its feedback or on an option. A quote stands on a Card only. Two at one place show in the order of this list. At most ${CARD_MEDIA_MAX} Slides and Sounds on a Card, ${QUESTION_MEDIA_MAX} in a Question and 1 in a feedback or an option.`,
    },
    provenance: { $ref: "#/$defs/provenance" },
  },
  $defs: {
    uuid: {
      type: "string",
      pattern:
        "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$",
      description:
        "A UUIDv4. Concept, Pool, Card and Question IDs are UUIDv4 and unique across the lesson.",
    },
    localId: {
      type: "string",
      pattern: "^[A-Za-z0-9_-]{1,64}$",
      not: { enum: ["__proto__", "constructor", "prototype"] },
      description:
        "A short stable identifier, unique within its Concept. Used for option and misconception IDs.",
    },
    text: { type: "string", minLength: 1, pattern: "\\S" },
    stem: {
      type: "string",
      minLength: 1,
      pattern: "\\S",
      not: {
        pattern:
          "\\b([Tt]he ([Ss]econd|[Tt]hird|[Oo]ther|[Aa]bove|[Ff]ormer|[Ll]atter)|[Bb]esides the|[Oo]ther than the|[Tt]his approach|[Aa]s mentioned|[Tt]hat same|[Tt]he previous)\\b",
      },
      description:
        'The Question text. It must stand alone with the Cards removed, so it may not contain an unbound reference such as "the above" or "this approach".',
    },
    concept: {
      type: "object",
      additionalProperties: false,
      required: ["id", "title", "poolId", "options", "cards"],
      properties: {
        id: { $ref: "#/$defs/uuid" },
        title: {
          $ref: "#/$defs/text",
          description: "The Concept title shown on the rail.",
        },
        statement: {
          $ref: "#/$defs/text",
          description:
            "Optional. What the learner can do after the Concept, as one sentence.",
        },
        poolId: {
          $ref: "#/$defs/uuid",
          description:
            "The ID of this Concept's Pool. Questions reference it as poolId.",
        },
        options: {
          type: "array",
          minItems: OPTION_COUNT,
          maxItems: OPTION_COUNT,
          items: { $ref: "#/$defs/option" },
          description:
            "Exactly three options shared by every MCQ in the Concept. Option IDs are unique in the Concept. The longest text may be at most 1.35 times the shortest.",
        },
        misconceptions: {
          type: "array",
          items: { $ref: "#/$defs/misconception" },
          default: [],
          description:
            "The beliefs a wrong option reveals. Optional only for a Concept without MCQs; every misconception must be named by the map of some MCQ in this Concept.",
        },
        cards: {
          type: "array",
          minItems: 2,
          items: { $ref: "#/$defs/card" },
          description: "At least two Cards. A Card teaches one idea.",
        },
      },
    },
    option: {
      type: "object",
      additionalProperties: false,
      required: ["id", "text"],
      properties: {
        id: { $ref: "#/$defs/localId" },
        text: {
          $ref: "#/$defs/text",
          description: "The option as the learner reads it.",
        },
      },
    },
    misconception: {
      type: "object",
      additionalProperties: false,
      required: ["id", "statement", "correctingCardId"],
      properties: {
        id: { $ref: "#/$defs/localId" },
        statement: {
          $ref: "#/$defs/text",
          description:
            "The belief itself, written as the learner would hold it.",
        },
        correctingCardId: {
          $ref: "#/$defs/uuid",
          description: "A Card in the same Concept that corrects the belief.",
        },
      },
    },
    card: {
      type: "object",
      additionalProperties: false,
      required: ["id", "heading", "body"],
      properties: {
        id: { $ref: "#/$defs/uuid" },
        heading: {
          $ref: "#/$defs/text",
          description: "The Card's one idea. It takes the same markup as body.",
        },
        body: {
          type: "array",
          minItems: 1,
          items: { $ref: "#/$defs/text" },
          description:
            'Paragraphs. Inline markup is limited to <code>, <em>, <strong>, <sub>, <sup>, <span data-color="red"> and <mark data-color="yellow">, with the colors red, orange, yellow, green, blue and purple; write &lt; for a literal <. The resolver refuses any other tag or attribute. 80 to 200 words across the Card after tags are stripped. The literal words of a source go in a quote in media instead, and those can be many. Write at least two paragraphs; the corrective view shows only the first.',
        },
      },
    },
    media: {
      oneOf: [
        { $ref: "#/$defs/slidesEntry" },
        { $ref: "#/$defs/soundEntry" },
        { $ref: "#/$defs/quoteEntry" },
      ],
    },
    quoteEntry: {
      type: "object",
      additionalProperties: false,
      required: ["at", "quote"],
      properties: {
        at: { $ref: "#/$defs/onCard" },
        quote: { $ref: "#/$defs/quote" },
      },
    },
    quote: {
      type: "object",
      additionalProperties: false,
      required: ["source", "by", "where", "text"],
      description:
        "Literal words of a source, shown apart from the Card's own words with its title and authors. They can be long: they do not count toward the 200 words of a Card.",
      properties: {
        source: {
          type: "integer",
          minimum: 0,
          description:
            "Which source: its place in the list sources, 0 for the first.",
        },
        by: {
          type: "string",
          minLength: 1,
          maxLength: CREDIT_MAX,
          pattern: "\\S",
          description:
            "Who wrote the words: the authors, or the organization behind them. The learner sees it with the title of the source.",
        },
        where: {
          type: "string",
          minLength: 1,
          maxLength: CREDIT_MAX,
          pattern: "\\S",
          description:
            "Where in the source the words are, such as Section 3.1, page 10.",
        },
        text: {
          type: "array",
          minItems: 1,
          items: {
            oneOf: [
              { $ref: "#/$defs/text" },
              { $ref: "#/$defs/quotedFormula" },
              { $ref: "#/$defs/quotedLines" },
            ],
          },
          description:
            "The words exactly as the source has them, one string for each paragraph, as long as they are. A line break in a string stays. The markup is the same as in body: <sub> and <sup> for formulas, and a highlight for what to look at.",
        },
      },
    },
    quotedFormula: {
      type: "object",
      additionalProperties: false,
      required: ["formula"],
      description:
        "A formula on lines of its own. Pieces at the same place in their rows stand under each other: the first ends where the second starts, so split a row before its =. A wide one scrolls sideways.",
      properties: {
        formula: {
          type: "array",
          minItems: 1,
          items: {
            type: "array",
            minItems: 1,
            contains: { $ref: "#/$defs/text" },
            items: { type: "string" },
          },
        },
      },
    },
    quotedLines: {
      type: "object",
      additionalProperties: false,
      required: ["lines"],
      description:
        "Code or a table: every space and line stays, letters are equally wide, and a long line scrolls sideways.",
      properties: { lines: { $ref: "#/$defs/text" } },
    },
    slidesEntry: {
      type: "object",
      additionalProperties: false,
      required: ["at", "slides"],
      properties: {
        at: { $ref: "#/$defs/place" },
        slides: { $ref: "#/$defs/slides" },
      },
    },
    soundEntry: {
      type: "object",
      additionalProperties: false,
      required: ["at", "sound"],
      properties: {
        at: { $ref: "#/$defs/place" },
        sound: { $ref: "#/$defs/sound" },
      },
    },
    place: {
      description: "Where it shows.",
      oneOf: [
        { $ref: "#/$defs/onCard" },
        { $ref: "#/$defs/inQuestion" },
        { $ref: "#/$defs/inFeedback" },
        { $ref: "#/$defs/onOption" },
      ],
    },
    sound: {
      type: "object",
      additionalProperties: false,
      required: ["abc"],
      description:
        "A button that plays notes. Nothing plays before the learner presses it.",
      properties: {
        abc: { $ref: "#/$defs/abc" },
        say: {
          type: "string",
          minLength: 1,
          maxLength: SAY_MAX,
          pattern: "\\S",
          description:
            "A sentence under the button, in plain text. On a Card it counts toward its words. In a Question with staff after, it shows after the answer.",
        },
        staff: {
          enum: ["shown", "after"],
          description:
            "shown puts the notes on a staff above the button. after, in a Question only, shows the staff once the learner has answered. Left out, there is only the button.",
        },
      },
    },
    onCard: {
      type: "object",
      additionalProperties: false,
      required: ["card", "after"],
      description: "Between the paragraphs of a Card.",
      properties: {
        card: { $ref: "#/$defs/uuid", description: "The Card's ID." },
        after: {
          type: "integer",
          minimum: 0,
          description:
            "How many of the Card's paragraphs stand above it. 0 is the top, under the heading.",
        },
      },
    },
    inQuestion: {
      type: "object",
      additionalProperties: false,
      required: ["question"],
      description: "Under the text of a Question, before the answers.",
      properties: {
        question: { $ref: "#/$defs/uuid", description: "The Question's ID." },
      },
    },
    inFeedback: {
      type: "object",
      additionalProperties: false,
      required: ["question", "feedback"],
      description: "Under the feedback, once the learner has answered.",
      properties: {
        question: { $ref: "#/$defs/uuid", description: "The Question's ID." },
        feedback: {
          oneOf: [{ const: true }, { $ref: "#/$defs/localId" }],
          description:
            "The option the feedback is about, or true for a numeric or short Question.",
        },
      },
    },
    onOption: {
      type: "object",
      additionalProperties: false,
      required: ["concept", "option"],
      description:
        "On one of the three options of a Concept, in every MCQ of it. All three have a picture, all three a Sound, or none anything.",
      properties: {
        concept: { $ref: "#/$defs/uuid", description: "The Concept's ID." },
        option: { $ref: "#/$defs/localId", description: "The option's ID." },
      },
    },
    slides: {
      oneOf: [{ $ref: "#/$defs/drawing" }, { $ref: "#/$defs/staves" }],
    },
    staves: {
      type: "object",
      additionalProperties: false,
      required: ["steps"],
      description:
        "One staff, or several that the learner goes through. They make no sound: that is a Sound.",
      properties: {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: MAX_STEPS,
          items: { $ref: "#/$defs/staffSlide" },
          description: "The slides in order, each with its own notes.",
        },
      },
    },
    staffSlide: {
      oneOf: [
        { $ref: "#/$defs/spokenStaff" },
        { $ref: "#/$defs/describedStaff" },
      ],
    },
    spokenStaff: {
      type: "object",
      additionalProperties: false,
      required: ["say", "abc"],
      properties: {
        say: { $ref: "#/$defs/say" },
        abc: { $ref: "#/$defs/abc" },
      },
    },
    describedStaff: {
      type: "object",
      additionalProperties: false,
      required: ["alt", "abc"],
      description: "Only in a Question or on an option.",
      properties: {
        alt: { $ref: "#/$defs/alt" },
        abc: { $ref: "#/$defs/abc" },
      },
    },
    drawing: {
      type: "object",
      additionalProperties: false,
      required: ["box", "svg", "steps"],
      description:
        "One still picture, or several that the learner goes through. They share one drawing, and each slide names what is different in it.",
      properties: {
        box: {
          type: "array",
          minItems: 2,
          maxItems: 2,
          prefixItems: [
            {
              type: "number",
              minimum: BOX.width[0],
              maximum: BOX.width[1],
            },
            {
              type: "number",
              minimum: BOX.height[0],
              maximum: BOX.height[1],
            },
          ],
          items: { type: "number" },
          description:
            "Width and height of the drawing. 320 wide fits a phone. Text is 13 high unless font-size says otherwise.",
        },
        svg: {
          type: "string",
          minLength: 1,
          maxLength: DRAWING_CHARACTERS,
          pattern: "\\S",
          description:
            'The drawing, without an outer <svg>. Only the elements and attributes in /docs/api-v1.md, "Slides". Colors are names.',
        },
        steps: {
          type: "array",
          minItems: 1,
          maxItems: MAX_STEPS,
          items: { $ref: "#/$defs/slide" },
          description: "The slides in order. One slide is one picture.",
        },
      },
    },
    slide: {
      oneOf: [
        { $ref: "#/$defs/spokenSlide" },
        { $ref: "#/$defs/describedSlide" },
      ],
    },
    spokenSlide: {
      type: "object",
      additionalProperties: false,
      required: ["say"],
      properties: {
        say: { $ref: "#/$defs/say" },
        do: { $ref: "#/$defs/changes" },
      },
    },
    describedSlide: {
      type: "object",
      additionalProperties: false,
      required: ["alt"],
      description: "Only in a Question or on an option.",
      properties: {
        alt: { $ref: "#/$defs/alt" },
        do: { $ref: "#/$defs/changes" },
      },
    },
    say: {
      type: "string",
      minLength: 1,
      maxLength: SAY_MAX,
      pattern: "\\S",
      description:
        "The sentence under the picture, in plain text. It says in words what the picture shows. On a Card it counts toward its words.",
    },
    alt: {
      type: "string",
      minLength: 1,
      maxLength: SAY_MAX,
      pattern: "\\S",
      description:
        "In place of say: what a screen reader says for a picture that shows no sentence.",
    },
    abc: {
      type: "string",
      minLength: 1,
      maxLength: ABC_CHARACTERS,
      pattern: "\\S",
      description:
        "The notes as ABC text. The part of ABC that is accepted is in the API document, under Sound.",
    },
    changes: {
      type: "array",
      maxItems: MAX_CHANGES,
      items: { $ref: "#/$defs/change" },
      description:
        "What changes on this slide. It stays changed on the slides after it.",
    },
    change: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      minProperties: 2,
      properties: {
        id: {
          type: "string",
          pattern: "^[A-Za-z][A-Za-z0-9_-]{0,39}$",
          description: "The id attribute of a part of the drawing.",
        },
        show: {
          const: true,
          description:
            "A part whose first change is show is hidden until then.",
        },
        hide: { const: true },
        move: {
          $ref: "#/$defs/twoNumbers",
          description:
            "[x, y]: how far the part stands from where it was drawn.",
        },
        turn: {
          $ref: "#/$defs/threeNumbers",
          description:
            "[degrees, x, y]: turned clockwise around the point x, y of the drawing.",
        },
        scale: {
          $ref: "#/$defs/threeNumbers",
          description:
            "[factor, x, y]: its size, with the point x, y of the drawing staying in place.",
        },
        fill: { $ref: "#/$defs/drawingColor" },
        stroke: { $ref: "#/$defs/drawingColor" },
      },
    },
    twoNumbers: {
      type: "array",
      minItems: 2,
      maxItems: 2,
      items: { type: "number", minimum: -10000, maximum: 10000 },
    },
    threeNumbers: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: { type: "number", minimum: -10000, maximum: 10000 },
    },
    drawingColor: {
      enum: [
        "none",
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
      ],
    },
    questionBase: {
      type: "object",
      required: [
        "id",
        "conceptId",
        "poolId",
        "type",
        "stem",
        "correctingCardId",
      ],
      properties: {
        id: { $ref: "#/$defs/uuid" },
        conceptId: {
          $ref: "#/$defs/uuid",
          description: "The Concept this Question checks.",
        },
        poolId: {
          $ref: "#/$defs/uuid",
          description: "The poolId of that Concept.",
        },
        type: { enum: ["mcq", "numeric", "short"] },
        reserved: {
          type: "boolean",
          default: false,
          description:
            "A reserved Question is never drawn by a Concept Check; the Wrap-up draws reserved Questions first. Each Pool needs at least one.",
        },
        stem: { $ref: "#/$defs/stem" },
        correctingCardId: {
          $ref: "#/$defs/uuid",
          description:
            "The Card in the Question's Concept shown after I don't know, or after a wrong numeric or short answer.",
        },
      },
    },
    question: {
      type: "object",
      description: "One Question. The type selects the variant.",
      allOf: [{ $ref: "#/$defs/questionBase" }],
      oneOf: [
        { $ref: "#/$defs/mcq" },
        { $ref: "#/$defs/numeric" },
        {
          $ref: "#/$defs/short",
        },
      ],
      unevaluatedProperties: false,
    },
    mcq: {
      type: "object",
      required: ["type", "key", "map", "feedback"],
      properties: {
        type: { const: "mcq" },
        key: {
          $ref: "#/$defs/localId",
          description:
            "The option ID of the correct option in the Concept's shared set.",
        },
        map: {
          type: "object",
          minProperties: OPTION_COUNT - 1,
          maxProperties: OPTION_COUNT - 1,
          propertyNames: { $ref: "#/$defs/localId" },
          additionalProperties: { $ref: "#/$defs/localId" },
          description:
            "One entry per distractor: the option ID maps to the ID of the misconception choosing it reveals. The key is not in the map.",
        },
        feedback: {
          type: "object",
          minProperties: OPTION_COUNT,
          maxProperties: OPTION_COUNT,
          propertyNames: { $ref: "#/$defs/localId" },
          additionalProperties: { $ref: "#/$defs/text" },
          description:
            "One sentence or two per option, including the key, keyed by option ID. It takes the same markup as a Card.",
        },
      },
    },
    numeric: {
      type: "object",
      required: ["type", "answer", "tolerance", "feedback"],
      properties: {
        type: { const: "numeric" },
        reserved: {
          const: false,
          description: "A numeric Question is never reserved.",
        },
        answer: {
          type: "number",
          description:
            "The number, which must appear in a Card of the Question's Concept.",
        },
        tolerance: {
          type: "number",
          exclusiveMinimum: 0,
          description:
            "Accepted distance from the answer. Set it from the claim, not the decimal. Zero is not allowed.",
        },
        unit: {
          type: "string",
          description: "Optional unit shown beside the input.",
        },
        feedback: {
          $ref: "#/$defs/text",
          description:
            "Shown after any answer. It takes the same markup as a Card.",
        },
      },
    },
    short: {
      type: "object",
      required: ["type", "answer", "feedback"],
      properties: {
        type: { const: "short" },
        answer: {
          $ref: "#/$defs/text",
          description:
            "The canonical answer. Matching ignores case and surrounding whitespace.",
        },
        aliases: {
          type: "array",
          items: { $ref: "#/$defs/text" },
          description: "Optional other accepted spellings.",
        },
        feedback: {
          $ref: "#/$defs/text",
          description:
            "Shown after any answer. It takes the same markup as a Card.",
        },
      },
    },
    source: {
      type: "object",
      additionalProperties: false,
      required: ["type", "title", "locator"],
      properties: {
        type: {
          $ref: "#/$defs/text",
          description:
            "The kind of source, such as specification, documentation, repository, commit or conversation.",
        },
        title: { $ref: "#/$defs/text" },
        locator: {
          $ref: "#/$defs/text",
          description:
            "A URL, path, commit SHA or other way to find the source again.",
        },
        capturedText: {
          type: ["string", "null"],
          description: "Optional excerpt captured at authoring time.",
        },
      },
    },
    provenance: {
      description:
        "Which agent authored the lesson. Provide every field or decline explicitly. Omission is invalid.",
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: [
            "status",
            "client",
            "harness",
            "model",
            "client_version",
            "session_reference",
          ],
          properties: {
            status: { const: "provided" },
            client: {
              $ref: "#/$defs/text",
              description: "The agent product, or unknown.",
            },
            harness: {
              $ref: "#/$defs/text",
              description: "The runtime the agent ran in, or unknown.",
            },
            model: {
              $ref: "#/$defs/text",
              description: "The model identifier, or unknown.",
            },
            client_version: {
              $ref: "#/$defs/text",
              description: "The client version, or unknown.",
            },
            session_reference: {
              $ref: "#/$defs/text",
              description:
                "An opaque reference to the authoring session, or unknown.",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["status"],
          properties: { status: { const: "declined" } },
        },
      ],
    },
  },
});
