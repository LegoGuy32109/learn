// Drawings are text from an agent that ends as elements on a signed-in page, so most of these are
// about what never gets there.
import { expect, test } from "bun:test";
import {
  drawSlide,
  DRAWING_COLORS,
  DRAWING_ELEMENTS,
  isChange,
  partsOnSlide,
  readDrawing,
} from "../../src/shared/lessons/drawing.js";
import { DOT } from "../support/slides.ts";

const drawing = (svg: string) => ({
  box: [320, 180],
  svg,
  steps: [{ say: "x" }],
});

const HOSTILE = [
  "<script>alert(1)</script>",
  "<image href='https://evil.example/x.png'/>",
  '<image href="https://evil.example/x.png"/>',
  '<use href="#a"/>',
  '<a href="javascript:alert(1)"><text x="1" y="1">x</text></a>',
  '<circle r="5" onload="alert(1)"/>',
  '<circle r="5" ONLOAD="alert(1)"/>',
  '<circle r="5" style="fill:url(https://evil.example)"/>',
  '<circle r="5" class="go"/>',
  '<circle r="5" fill="url(#x)"/>',
  '<circle r="5" fill="red;}body{display:none"/>',
  '<circle r="5" xlink:href="x"/>',
  "<foreignObject><p>x</p></foreignObject>",
  '<animate attributeName="r" to="9"/>',
  "<style>*{display:none}</style>",
  '<g></g></svg><img src=x onerror="alert(1)">',
  '<!--><img src=x onerror="alert(1)">-->',
  "<![CDATA[<script>alert(1)</script>]]>",
  '<text x="1" y="1"><script>alert(1)</script></text>',
  '<text x="1" y="1"&gt;x</text>',
  '<path d="M0 0" / onload="alert(1)">',
  '<path d="M0 0&quot; onload=&quot;alert(1)"/>',
  '<g id="a"><g id="a"></g></g>',
  '<g transform="translate(1,2) url(x)"/>',
  '<text x="1" y="1" font-size="2">x</text>',
  "words on their own",
  '<g><circle r="5"/>',
  '<circle r="5"></rect>',
  "",
];

/** Every tag and attribute the page would get. */
function onPage(html: string) {
  const tags = [...html.matchAll(/<\/?([^\s>/]+)([^>]*)>/g)];
  return {
    tags: new Set(tags.map(([, name]) => name)),
    attributes: new Set(
      tags.flatMap(([, , rest]) =>
        [...rest.matchAll(/([^\s=]+)="/g)].map(([, name]) => name),
      ),
    ),
  };
}

test("nothing outside the lists passes, and none of it reaches the page", () => {
  const allowed = onPage(drawSlide(DOT, 1));
  for (const svg of HOSTILE) {
    expect(readDrawing(svg).problems.length, svg).toBeGreaterThan(0);
    const html = drawSlide(drawing(`${svg}${DOT.svg}`), 0);
    const { tags, attributes } = onPage(html);
    for (const tag of tags) {
      expect(["svg", "g", "path", "circle", "text"], svg).toContain(tag);
    }
    for (const attribute of attributes) {
      expect(
        [...allowed.attributes, "transform", "font-size"],
        `${svg}: ${attribute}`,
      ).toContain(attribute);
    }
    expect(html, svg).not.toMatch(/evil|url\(|javascript|<img/);
  }
});

test("each problem says what to write instead", () => {
  const say = (svg: string) => readDrawing(svg).problems.join(" ");
  expect(say('<rect fill="#ff0000"/>')).toContain(
    "Colors are names: none, ink",
  );
  expect(say('<rect style="x"/>')).toContain("<rect> has style. Use only id");
  expect(say("<image/>")).toContain("<image> is not allowed. Use only g, path");
  expect(say("<g>loose</g>")).toContain('"loose" stands outside a <text>');
});

test("a drawing that is too large says so, and costs no more to read", () => {
  const many = '<circle r="1"/>'.repeat(DRAWING_ELEMENTS + 1);
  expect(readDrawing(many).problems).toEqual([
    "The drawing has 201 elements; the most is 200.",
  ]);
  const started = performance.now();
  for (const piece of ["<", "<g ", '<g a="', "<g>", "&", '<path d="M0 0']) {
    expect(readDrawing(piece.repeat(200_000)).problems).not.toEqual([]);
  }
  expect(performance.now() - started).toBeLessThan(2000);
});

test("text keeps its characters, and a literal < stays text", () => {
  const html = drawSlide(
    drawing('<text x="1" y="1">a &lt; b & c <tspan>F♯</tspan></text>'),
    0,
  );
  expect(html).toContain("a &lt; b &amp; c <tspan>F♯</tspan>");
});

test("a slide is computed from the drawing and the changes up to it", () => {
  const looks = (slide: number) => {
    const parts = partsOnSlide(DOT.steps, slide);
    return [
      parts.get("dot")?.move,
      parts.get("dot")?.fill,
      parts.get("word")?.hidden,
    ];
  };
  expect(looks(0)).toEqual([[0, 0], null, true]);
  expect(looks(1)).toEqual([[120, 0], null, false]);
  // Measured from the drawing, not from the slide before.
  expect(looks(2)).toEqual([[240, 0], "green", true]);
});

test("a hidden part is not in the picture, and a moved, turned or scaled one names its point", () => {
  expect(drawSlide(DOT, 0)).not.toContain("halfway");
  expect(drawSlide(DOT, 1)).toContain("halfway");
  const turned = drawSlide(
    {
      ...drawing('<g id="a"><circle r="5"/></g>'),
      steps: [
        {
          say: "x",
          do: [
            { id: "a", move: [1, 2], turn: [90, 10, 20], scale: [2, 10, 20] },
          ],
        },
      ],
    },
    0,
  );
  expect(turned).toContain(
    '<g transform="translate(1 2) rotate(90 10 20) translate(10 20) scale(2) translate(-10 -20)">',
  );
});

test("every color has a shade in the style sheet, and no ID reaches the page", async () => {
  const css = await Bun.file(
    new URL("../../public/css/app.css", import.meta.url),
  ).text();
  for (const color of DRAWING_COLORS) {
    expect(css).toContain(`--draw-${color}: var(`);
    const html = drawSlide(drawing(`<rect id="a" fill="${color}"/>`), 0);
    expect(html).toContain(`<rect fill="var(--draw-${color})">`);
  }
});

test("a change has a part and at least one known change with a value it can have", () => {
  for (const change of [
    { id: "a", show: true },
    { id: "a", fill: "none", turn: [-45, 0, 0] },
  ]) {
    expect(isChange(change), JSON.stringify(change)).toBe(true);
  }
  for (const change of [
    null,
    [],
    { show: true },
    { id: "a" },
    { id: "1", show: true },
    { id: "a", show: false },
    { id: "a", draw: true },
    { id: "a", move: [1] },
    { id: "a", move: ["1", "2"] },
    { id: "a", move: [Infinity, 0] },
    { id: "a", scale: 2 },
    { id: "a", fill: "#fff" },
    { id: "a", constructor: true },
  ]) {
    expect(isChange(change), JSON.stringify(change)).toBe(false);
  }
});
