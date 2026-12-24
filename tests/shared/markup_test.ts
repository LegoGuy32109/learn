// The markup rule from both sides: what the resolver refuses, and what the browser shows whatever is
// stored. The second half matters most, because revisions from before the rule are still in the database.
import { expect, test } from "bun:test";
import {
  MARKUP_COLORS,
  markupProblems,
  plainAsMarkup,
  renderMarkup,
} from "../../src/shared/lessons/markup.js";

const clean = { refused: [], unpaired: [] };

/** Texts that would run code, load something or change the page if they reached it as HTML. */
const HOSTILE = [
  "<script>alert(1)</script>",
  "<SCRIPT>alert(1)</SCRIPT>",
  "<scr\0ipt>alert(1)</scr\0ipt>",
  "<script\n>alert(1)</script\n>",
  "<img src=x onerror=alert(1)>",
  "<img/src=x/onerror=alert(1)>",
  "<svg onload=alert(1)>",
  "<svg><style><img src=x onerror=alert(1)></style></svg>",
  '<a href="javascript:alert(1)">x</a>',
  '<a href="java&#115;cript:alert(1)">x</a>',
  "<iframe srcdoc='<script>alert(1)</script>'>",
  "<math><mi xlink:href=data:x>",
  '<em onclick="alert(1)">x</em>',
  '<em style="position:fixed">x</em>',
  "<em/onclick=alert(1)>x</em>",
  '<code class="go">x</code>',
  '<mark data-color="yellow" onmouseover="alert(1)">x</mark>',
  '<mark data-color="yellow"onmouseover="alert(1)">x</mark>',
  '<span data-color="red" >x</span>',
  '<span data-color="#f00">x</span>',
  '<span data-color="red;x">x</span>',
  "<span data-color='red'>x</span>",
  "<span data-color=red>x</span>",
  "<span>x</span>",
  "<EM>x</EM>",
  "<!-- <em> -->",
  "<!DOCTYPE html>",
  "<?php echo 1 ?>",
  "</script>",
  "</ em>",
  "<em",
  '<em x="',
  "<<script>alert(1)//<</script>",
  "<em><script>alert(1)</script></em>",
  "<template><script>alert(1)</script></template>",
  "</p><button data-action='erase'>x</button>",
];

/** Every tag HTML would find in the rendered text. */
function tags(html: string): string[] {
  return html.match(/<[A-Za-z/!?][^>]*>?/g) ?? [];
}

const ALLOWED = new RegExp(
  `^<(?:/?(?:code|em|strong|sub|sup|mark)|/span|(?:span|mark) data-color="(?:${MARKUP_COLORS.join("|")})")>$`,
);

test("every allowed tag passes and renders as it was written", () => {
  const texts = [
    "Plain words, 1 < 2, a <3 and R&D.",
    "<code>max-age</code>, <em>fresh</em> and <strong>stale</strong>",
    "𝛾<sub>0</sub> and 𝜕<sup>2</sup>Γ",
    "<mark>yellow</mark>",
    "<strong>a <em>b <code>c</code></em></strong>",
    ...MARKUP_COLORS.map(
      (color) =>
        `<span data-color="${color}">a</span> <mark data-color="${color}">b</mark>`,
    ),
  ];
  for (const text of texts) {
    expect(markupProblems(text), text).toStrictEqual(clean);
    expect(tags(renderMarkup(text)), text).toStrictEqual(tags(text));
  }
});

test("character references stay, and a bare & or < is written as one", () => {
  expect(renderMarkup("Vec&lt;T&gt; &amp; &#60;b&#x3E;")).toStrictEqual(
    "Vec&lt;T&gt; &amp; &#60;b&#x3E;",
  );
  expect(renderMarkup("a < b && c > d")).toStrictEqual(
    "a &lt; b &amp;&amp; c &gt; d",
  );
});

test("everything else is refused, named in the message, and never rendered as a tag", () => {
  for (const text of HOSTILE) {
    expect(markupProblems(text).refused.length, text).toBeGreaterThan(0);
    for (const tag of tags(renderMarkup(text))) {
      expect(tag, `${text} rendered ${tag}`).toMatch(ALLOWED);
    }
  }
  expect(markupProblems('a <a href="x">b</a> c').refused).toStrictEqual([
    '<a href="x">',
    "</a>",
  ]);
  expect(
    markupProblems(`<img src="${"x".repeat(90)}">`).refused[0].length,
  ).toBeLessThan(50);
});

test("hostile text hidden between and inside allowed tags does not render either", () => {
  for (const inner of HOSTILE) {
    for (const text of [
      `<em>${inner}</em>`,
      `<mark data-color="${inner}">x</mark>`,
      `<co${inner}de>x</code>`,
      `&lt;${inner}&gt;`,
      `<${inner}`,
    ]) {
      for (const tag of tags(renderMarkup(text))) {
        expect(tag, `${text} rendered ${tag}`).toMatch(ALLOWED);
      }
    }
  }
});

test("a tag without its pair is refused, and rendering always closes what it opened", () => {
  expect(markupProblems("<em>a").unpaired).toStrictEqual(["<em>"]);
  expect(markupProblems("a</em>").unpaired).toStrictEqual(["</em>"]);
  expect(
    markupProblems("<em><strong>a</em></strong>").unpaired.length,
  ).toBeGreaterThan(0);
  expect(renderMarkup("<em>a")).toStrictEqual("<em>a</em>");
  expect(renderMarkup("a</em>b")).toStrictEqual("ab");
  expect(renderMarkup("<em><strong>a</em></strong>b")).toStrictEqual(
    "<em><strong>a</strong></em>b",
  );
});

test("a long text of nothing but tag starts is read in linear time", () => {
  const started = performance.now();
  markupProblems("<".repeat(400_000) + "a");
  markupProblems("<a".repeat(200_000));
  renderMarkup("<a".repeat(200_000));
  renderMarkup('<span data-color="'.repeat(40_000));
  expect(performance.now() - started).toBeLessThan(2000);
});

test("plain text reads the same after rendering", () => {
  expect(renderMarkup(plainAsMarkup("Vec<T> & &lt; <b>"))).toStrictEqual(
    "Vec&lt;T&gt; &amp; &amp;lt; &lt;b&gt;",
  );
});
